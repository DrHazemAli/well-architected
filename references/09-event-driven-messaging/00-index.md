---
title: Event-Driven Messaging
folder: 09-event-driven-messaging
order: 9
audience: [engineer, architect]
sources_verified: 2026-12-14
---

# 09 - Event-Driven Messaging

Asynchronous messaging buys decoupling and durability and pays in duplicates, ordering, replay and schema evolution; this folder holds the mechanics that keep those costs bounded.

## What is in this folder

| File | Question it answers |
|---|---|
| [01-messaging-models-and-delivery-guarantees.md](01-messaging-models-and-delivery-guarantees.md) | Queue, log or pub/sub, and what does the broker actually guarantee? |
| [02-transactional-outbox-and-cdc.md](02-transactional-outbox-and-cdc.md) | How do you publish an event exactly when the database commits? |
| [03-event-sourcing-and-event-stores.md](03-event-sourcing-and-event-stores.md) | What changes when the event log is the source of truth? |
| [04-idempotency-ordering-and-poison-messages.md](04-idempotency-ordering-and-poison-messages.md) | How do you survive duplicates, reordering and a message that always fails? |

Diagram: [assets/outbox-flow.svg](assets/outbox-flow.svg) shows the write transaction, the outbox table, the relay and the consumers.

## The default position

Assume at-least-once delivery, no global ordering, and consumers that can be restarted at any point. Design every consumer to be idempotent and every producer to write through an outbox. Everything else in this folder follows from those two assumptions.

## Related folders

- Read models built from these events: [../08-cqrs-read-models/](../08-cqrs-read-models/00-index.md)
- Multi-step consistency: [../10-count-reconciliation/04-sagas-compensation-and-money-safety.md](../10-count-reconciliation/04-sagas-compensation-and-money-safety.md)
- Why events are shaped by the domain: [../05-domain-driven-design/04-domain-events-and-event-storming.md](../05-domain-driven-design/04-domain-events-and-event-storming.md)

## Related skills

- [`reliable-messaging`](../../skills/software-design/reliable-messaging/SKILL.md)
- [`event-driven-architecture`](../../skills/software-design/event-driven-architecture/SKILL.md)
- [`azure-messaging-integration`](../../skills/cloud/microsoft/azure/azure-messaging-integration/SKILL.md)
