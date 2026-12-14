---
title: The Transactional Outbox and Change Data Capture
folder: 09-event-driven-messaging
order: 2
sources_verified: 2026-12-14
---

# The Transactional Outbox and Change Data Capture

Write the event to the same database transaction as the state change, then publish it from that table, so a crash can delay an event but can never lose it while keeping the state change.

> **The principle I use here.** State and message commit together or not at all. The outbox is the boundary between the database and the log. See [Idempotency and ambiguous outcomes](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/mission-critical-systems/02-idempotency-and-ambiguous-outcomes.md).

## The problem it solves

The naive producer does two things: commit to the database, then publish to the broker. Two writes, one failure domain each:

- Commit succeeds, publish fails: the world never learns. A customer paid and no invoice was issued.
- Publish succeeds, commit fails: the world learns something untrue. A shipment is dispatched for an order that rolled back.

A distributed transaction spanning a database and a broker needs support in both systems and adds a coordinator to operate. Where that is not available, the outbox replaces the second write with a local one.

## The mechanism

```sql
BEGIN;
  INSERT INTO orders (...) VALUES (...);
  INSERT INTO outbox (id, aggregate_id, type, payload, occurred_at, version)
    VALUES (gen_random_uuid(), 'order-123', 'OrderPlaced', '{...}', now(), 1);
COMMIT;
```

A relay reads unpublished rows in order and publishes them, marking each as sent. Because the row is in the same transaction as the state change, the two are atomic. Because the relay retries, delivery is at-least-once, so consumers must be idempotent, per [04-idempotency-ordering-and-poison-messages.md](04-idempotency-ordering-and-poison-messages.md).

## Relay options

| Approach | How it works | Trade |
|---|---|---|
| Polling publisher | A background job selects unsent rows and publishes them | Simple, portable, adds latency equal to the poll interval |
| Log tailing (CDC) | A connector reads the database log and emits change rows | Low latency, no application code, needs connector operations |
| In-process dispatch after commit | Application publishes after the commit returns | Fast, but loses events if the process dies between commit and publish |

The third option is not an outbox. It is the dual write with a smaller window, and it is acceptable only for events whose loss is tolerable, which you should state explicitly.

Change data capture tools such as Debezium read the database's transaction log and publish row changes, which means no outbox table and no application change. The cost is a connector to operate, a schema coupling between table shape and event shape, and care around the initial snapshot.

## Ordering and cleanup

- **Order per aggregate.** Include a monotonically increasing version per aggregate so consumers can reject an older event that arrives late.
- **Do not assume global order.** Parallel relays or partitioned publishing will interleave aggregates, which is fine if consumers only require per-aggregate order.
- **Delete or archive sent rows.** An outbox that grows forever becomes the largest table in the database. Archive by time or move to a log.
- **Bound the relay's batch and rate.** A backlog after an outage will otherwise hit the broker and the consumers at full speed.

## Outbox per module

In a modular monolith, give each module its own outbox table in its own schema. A single shared outbox creates a coordination point across modules and makes it impossible to extract one module later without untangling the table, which matters for [../06-modular-monolith-blueprint/04-extraction-path-to-services.md](../06-modular-monolith-blueprint/04-extraction-path-to-services.md).

## Operational checklist

- Relay lag metric, alerted on the same threshold as the consumer's staleness contract.
- Dead-letter path for rows the broker rejects permanently.
- Idempotent consumer tests, including duplicate delivery.
- Outbox growth and cleanup job with a retention policy.
- A documented recovery procedure for "broker was down for two hours".

## Sources

- [Transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html), microservices.io. Supports: the pattern and its guarantees.
- [Saga pattern](https://microservices.io/patterns/data/saga.html), microservices.io. Supports: why local transactions plus events replace distributed transactions.
- [Apache Kafka documentation](https://kafka.apache.org/documentation/). Supports: producer idempotence and transactions.
- [Exactly-once semantics in Kafka](https://www.confluent.io/blog/exactly-once-semantics-are-possible-heres-how-apache-kafka-does-it/), Confluent. Supports: the boundary of broker-level guarantees.
- [Dead Letter Channel](https://www.enterpriseintegrationpatterns.com/patterns/messaging/DeadLetterChannel.html), Enterprise Integration Patterns. Supports: four classic styles and the pattern vocabulary (message channel, router, splitter, aggregator, translator,....
## Related

- [01-messaging-models-and-delivery-guarantees.md](01-messaging-models-and-delivery-guarantees.md)
- [04-idempotency-ordering-and-poison-messages.md](04-idempotency-ordering-and-poison-messages.md)
- [../10-count-reconciliation/03-reconciliation-design-and-drift-detection.md](../10-count-reconciliation/03-reconciliation-design-and-drift-detection.md)

## Related skills

- [`reliable-messaging`](../../skills/software-design/reliable-messaging/SKILL.md)
- [`data-access-patterns`](../../skills/software-engineering/data-access-patterns/SKILL.md)
- [`event-driven-architecture`](../../skills/software-design/event-driven-architecture/SKILL.md)
- [`azure-messaging-integration`](../../skills/cloud/microsoft/azure/azure-messaging-integration/SKILL.md)
