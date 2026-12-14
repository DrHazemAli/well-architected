---
title: Idempotency, Ordering and Poison Messages
folder: 09-event-driven-messaging
order: 4
sources_verified: 2026-12-14
---

# Idempotency, Ordering and Poison Messages

With at-least-once delivery, duplicates are normal, order is per-key only, and some messages will never succeed, so every consumer needs three mechanisms: a dedupe key, a version check, and a dead letter path.

> **The principle I use here.** Assume the same message arrives twice and the acknowledgement is lost. That assumption is the design. See [Idempotency and ambiguous outcomes](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/mission-critical-systems/02-idempotency-and-ambiguous-outcomes.md).

## Idempotency

An operation is idempotent when repeating it has the same effect as doing it once. Three implementation patterns, in order of strength:

1. **Natural idempotency.** Design the operation so repetition is harmless: `UPDATE orders SET status = 'shipped' WHERE id = ?` is idempotent; `UPDATE orders SET status_count = status_count + 1` is not.
2. **Dedupe table.** Record processed message ids in the same transaction as the effect, and reject a repeat. Needs a retention window longer than the maximum redelivery window.
3. **Idempotency key on the API.** For client-initiated writes, accept a client-generated key, store the response against it, and return the stored response on retry. Stripe documents this approach in detail and it is the pattern to copy for payment-like operations.

For financial movements, idempotency must be enforced by the ledger itself (a unique constraint on the entry reference), not only by the consumer, because a second path to the same write will eventually appear.

## Ordering

Global ordering is expensive and needs a single coordination point. Design for per-key ordering and tolerance elsewhere unless a rule genuinely requires cross-key order:

- **Version every event per aggregate.** Consumers ignore an event whose version is not greater than the last applied version.
- **Carry the previous version or a sequence number** so gaps are detectable, not just reorderings.
- **Partition by the key you need ordered** (aggregate id, or tenant id when cross-aggregate order within a tenant matters).
- **Do not build business rules on cross-key order.** If two events from different aggregates must be ordered, the design needs a single aggregate or an explicit coordination step, not a bigger promise from the broker.

## Poison messages

A message that fails deterministically will fail on every retry. Without a dead letter path it blocks its partition or queue, and the symptom looks like a consumer outage.

The pipeline that keeps this bounded:

1. **Bounded retries** with exponential backoff and jitter, for transient failures ([Retry pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/retry)).
2. **Classification**: transient (timeout, lock contention, throttling) versus permanent (schema violation, unknown type, business rule rejection).
3. **Dead letter channel** for permanent failures and for retries exhausted, carrying the original message, the error, the attempt count and the consumer identity ([Dead Letter Channel](https://www.enterpriseintegrationpatterns.com/patterns/messaging/DeadLetterChannel.html)).
4. **Quarantine, do not drop.** A dead letter queue that nobody reads is a silent data loss mechanism.
5. **Replay tooling.** A documented way to inspect, fix and re-inject a dead-lettered message, with the same idempotency guarantees on re-injection.
6. **Alert on depth.** Dead letter depth and age are first-class metrics, per [../13-reliability-and-observability/03-observability-and-telemetry.md](../13-reliability-and-observability/03-observability-and-telemetry.md).

## Schema and version failures

The most common permanent failure is a payload the consumer cannot parse. Handle it deliberately:

- Validate against the schema on receipt, before touching state.
- Route unknown versions to a quarantine topic rather than crashing the consumer, so a new producer version does not stop the stream.
- Publish a compatibility policy with the schema, per [../05-domain-driven-design/03-context-mapping-and-integration-contracts.md](../05-domain-driven-design/03-context-mapping-and-integration-contracts.md).

## Test list for a consumer

- Same message delivered twice: state changes once.
- Messages delivered out of order: final state matches the correct order.
- Message with an unknown type or version: quarantined, consumer keeps running.
- Message that throws a transient error: retried, then succeeds.
- Message that throws a permanent error: dead lettered with full context, alert fired.
- Consumer restarted mid-batch: no message skipped, duplicates tolerated.

## Sources

- [Idempotent requests](https://docs.stripe.com/api/idempotent_requests), Stripe. Supports: idempotency keys for client writes.
- [Idempotent Receiver](https://www.enterpriseintegrationpatterns.com/patterns/messaging/IdempotentReceiver.html) and [Dead Letter Channel](https://www.enterpriseintegrationpatterns.com/patterns/messaging/DeadLetterChannel.html), Enterprise Integration Patterns. Supports: four classic styles and the pattern vocabulary (message channel, router, splitter, aggregator, translator,....
- [Retry pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/retry), Microsoft. Supports: bounded retries with backoff for transient failures.
- [Timeouts, retries and backoff with jitter](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/), AWS Builders' Library. Supports: why full jitter matters.
- [Exponential Backoff and Jitter](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/), AWS Architecture Blog. Supports: exponential backoff with jitter.
- [Apache Kafka documentation](https://kafka.apache.org/documentation/). Supports: partitioning and consumer offsets.

## Related

- [01-messaging-models-and-delivery-guarantees.md](01-messaging-models-and-delivery-guarantees.md)
- [02-transactional-outbox-and-cdc.md](02-transactional-outbox-and-cdc.md)
- [../10-count-reconciliation/03-reconciliation-design-and-drift-detection.md](../10-count-reconciliation/03-reconciliation-design-and-drift-detection.md)

## Related skills

- [`reliable-messaging`](../../skills/software-design/reliable-messaging/SKILL.md)
- [`background-jobs-scheduling`](../../skills/software-engineering/background-jobs-scheduling/SKILL.md)
- [`resilience-patterns`](../../skills/software-engineering/resilience-patterns/SKILL.md)
- [`concurrency`](../../skills/software-engineering/concurrency/SKILL.md)
