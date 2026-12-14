---
title: Count Reconciliation
folder: 10-count-reconciliation
order: 10
audience: [engineer, architect, finance systems owner]
sources_verified: 2026-12-14
---

# 10 - Count Reconciliation

Any number that is derived, cached, aggregated or transferred across a boundary will eventually disagree with its source, so the design question is not whether drift happens but how fast you detect it and how safely you repair it.

## What is in this folder

| File | Question it answers |
|---|---|
| [01-consistency-models-for-counters-and-ledgers.md](01-consistency-models-for-counters-and-ledgers.md) | Which consistency guarantee does this number actually need? |
| [02-double-entry-ledgers-and-invariants.md](02-double-entry-ledgers-and-invariants.md) | How do you record money so that it cannot silently go wrong? |
| [03-reconciliation-design-and-drift-detection.md](03-reconciliation-design-and-drift-detection.md) | How do you find and repair drift before a customer or auditor does? |
| [04-sagas-compensation-and-money-safety.md](04-sagas-compensation-and-money-safety.md) | How do multi-step operations stay correct when a step fails halfway? |

Diagram: [assets/reconciliation-loop.svg](assets/reconciliation-loop.svg) shows the ledger, the derived counters and the reconciliation job that compares them.

## The three numbers that always drift

1. **Counters**: stock on hand, seats remaining, credits left, open tickets.
2. **Aggregates**: tenant usage totals, invoice sums, dashboard figures.
3. **Transfers**: what one system recorded versus what the other system recorded.

Each has a different repair path, and mixing them up is how a "small fix" becomes a financial incident. This folder separates them deliberately.

## Related folders

- Where the write model lives: [../05-domain-driven-design/02-aggregates-invariants-and-consistency.md](../05-domain-driven-design/02-aggregates-invariants-and-consistency.md)
- Derived read models: [../08-cqrs-read-models/03-consistency-rebuild-and-backfill.md](../08-cqrs-read-models/03-consistency-rebuild-and-backfill.md)
- Delivery mechanics: [../09-event-driven-messaging/04-idempotency-ordering-and-poison-messages.md](../09-event-driven-messaging/04-idempotency-ordering-and-poison-messages.md)

## Related skills

- [`consistency-models`](../../skills/software-design/consistency-models/SKILL.md)
- [`reliable-messaging`](../../skills/software-design/reliable-messaging/SKILL.md)
- [`live-db-deleted-rows-recovery`](../../skills/data-recovery/live-db-deleted-rows-recovery/SKILL.md)
