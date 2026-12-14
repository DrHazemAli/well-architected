---
title: Consistency, Rebuild and Backfill
folder: 08-cqrs-read-models
order: 3
sources_verified: 2026-12-14
---

# Consistency, Rebuild and Backfill

A read model is a cache of a decision, so it needs the same treatment as any cache: a stated staleness bound, a way to detect drift, and a rebuild you have actually run before the day you need it.

> **The principle I use here.** A projection you cannot rebuild is a second source of truth. The rebuild path is part of the design. See [Recovery rehearsal and resumption](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/mission-critical-systems/05-recovery-rehearsal-and-resumption.md).

## Three sources of read-model error

| Source | Example | Detection |
|---|---|---|
| Lag | Projector is 40 seconds behind; the user sees yesterday's status | Lag metric versus the staleness contract |
| Missed or skipped events | Broker retention expired during an outage; the offset advanced past a gap | Offset continuity check, gap alert |
| Projection bug | A handler mapped a status incorrectly for a month | Recompute from source and compare |

Lag is normal and bounded. Missed events and bugs are defects, and both need a comparison against the source of truth to find.

## Rebuild strategies

**Replay from the event log.** The cleanest option when the log retains the full history: reset the offset to the beginning, project into a new table or index, then swap. Requirements: retention long enough, replay speed that fits the window, and a way to serve reads during the rebuild.

**Rebuild from the write model.** When history is not fully retained, or the read model depends on data the log never carried, rebuild by querying current state in batches. Slower and lossier, since intermediate states are lost, but always available.

**Dual-write to a new shape.** For a schema change, project into the new shape while the old one serves traffic, compare outputs on a sample, then cut over. This is the expand-and-contract discipline applied to a read model, and the safest path for a large one.

Whichever you choose, build into a separate table or index and swap by name. Rebuilding in place means serving partial data for the duration.

## Serving reads during a rebuild

- **Versioned read stores**: `orders_v2` built alongside `orders_v1`, with the application pointing at an alias you flip.
- **Backfill then catch-up**: load historical state, then switch to the live stream from the offset the backfill reached. Getting this seam wrong is the most common rebuild defect, so record the watermark explicitly.
- **Read-through fallback**: for a small set of critical screens, fall back to the write model while the projection is unavailable, with a documented latency cost.

## Detecting drift before a user does

A periodic comparison is cheap insurance:

```
For a sample of 1,000 entities (or all entities changed in the last hour):
  read model total  vs  recomputed total from the write model
  status field      vs  recomputed status
Report mismatches with entity ids.
```

Run it on a schedule, alert on any mismatch above zero for money-bearing data, and keep a rolling mismatch count as a health metric. For financial counters the same comparison is the reconciliation job described in [../10-count-reconciliation/03-reconciliation-design-and-drift-detection.md](../10-count-reconciliation/03-reconciliation-design-and-drift-detection.md).

## Read-your-writes for the acting user

When a user performs a command and immediately loads a list, eventual consistency produces a confusing moment where the change appears to have vanished. Documented options:

1. Return the updated read model from the command response, so the client renders it without a second read.
2. Track the projection offset reached by the command's write and wait for the read model to reach it, with a short timeout and a fallback.
3. Route the acting user's own reads to the write model for a short window.

Pick one and state it in the API documentation. Users tolerate "seconds behind" when the interface says so; they do not tolerate a disappearing record.

## Backfill after adding a projection

Adding a new read model to an existing system requires history. Sequence:

1. Deploy the projector with the new projection disabled.
2. Backfill from the write model or the log into the new store.
3. Record the watermark at which the backfill finished.
4. Enable live projection from that watermark.
5. Compare a sample against the source before routing traffic.

## Sources

- [CQRS pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/cqrs), Microsoft. Supports: rebuild and consistency considerations.
- [Materialized View pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/materialized-view), Microsoft. Supports: refresh and staleness tradeoffs.
- [Event Sourcing pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/event-sourcing), Microsoft. Supports: replay as a rebuild mechanism.
- [Apache Kafka documentation](https://kafka.apache.org/documentation/). Supports: retention, offsets, log compaction.

## Related

- [02-read-model-design-and-projections.md](02-read-model-design-and-projections.md)
- [04-cqrs-failure-modes-and-cost.md](04-cqrs-failure-modes-and-cost.md)
- [../10-count-reconciliation/03-reconciliation-design-and-drift-detection.md](../10-count-reconciliation/03-reconciliation-design-and-drift-detection.md)

## Related skills

- [`cqrs-read-models`](../../skills/software-design/cqrs-read-models/SKILL.md)
- [`consistency-models`](../../skills/software-design/consistency-models/SKILL.md)
- [`reliable-messaging`](../../skills/software-design/reliable-messaging/SKILL.md)
- [`schema-migrations`](../../skills/software-engineering/schema-migrations/SKILL.md)
