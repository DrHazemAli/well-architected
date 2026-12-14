---
title: Messaging Models and Delivery Guarantees
folder: 09-event-driven-messaging
order: 1
sources_verified: 2026-12-14
---

# Messaging Models and Delivery Guarantees

Pick the broker model from the semantics you need (work distribution, replay, fan-out), and read the guarantee the broker actually offers rather than the one on the marketing page.

> **The principle I use here.** Delivery is at-least-once until proven otherwise. Design the consumer for the duplicate before arguing about the broker. See [Idempotency and ambiguous outcomes](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/mission-critical-systems/02-idempotency-and-ambiguous-outcomes.md). The authority and representation boundary is in [The hidden boundaries of modern AI](https://techcommunity.microsoft.com/blog/educatordeveloperblog/the-hidden-boundaries-of-modern-ai/4522995).

## Three models

| Model | Behaviour | Typical technology |
|---|---|---|
| Queue | Each message delivered to one consumer; removed on acknowledgement | RabbitMQ queues, Azure Service Bus queues, SQS |
| Log | Messages appended to a partitioned, ordered log; consumers track their own offset and can replay | Kafka, Event Hubs, Kinesis |
| Pub/sub topic | Each subscription receives a copy; fan-out to independent consumers | Service Bus topics, SNS, RabbitMQ exchanges |

The log model is the one that changes design thinking, because retention and replay make it possible to rebuild a consumer's state from history. In Kafka's model a consumer group is a set of consumers that cooperate to read a topic's partitions in parallel. Three positions get confused, so keep them apart: a consumer's position is where it has read up to in a partition; the committed offset is the next offset the group intends to read, which is not the same as the last message it processed; and the committed offsets live in the internal `__consumer_offsets` topic, keyed by group, topic and partition. The committing member is named in the commit itself, which carries the group id, the member id and the generation or member epoch, but it is not part of the key used to read an offset back: the fetch request asks for a group and a set of topic-partitions. A restarted consumer therefore resumes from the group's committed offset for that partition, whoever committed it. A rebalance redistributes partitions when consumers join or leave the group. Ordering therefore holds within a partition, not across a topic.

## Delivery guarantees, in plain terms

- **At most once**: the consumer acknowledges before processing. A crash loses the message.
- **At least once**: the consumer acknowledges after processing. A crash or timeout means redelivery, so duplicates are normal.
- **Exactly once**: only meaningful within a defined scope, and the scope is the broker's own read-process-write path. Once your side effect is a row in another database or an HTTP call, the guarantee ends at the boundary and you are back to at-least-once plus idempotency. Treat any claim of exactly-once end to end as a claim about one specific transaction boundary, and ask which.

This is why "we use exactly-once" is usually an incomplete sentence. Ask: exactly once for what, across which boundary, under which failure?

## Consumer groups and scaling

- Adding consumers to a group adds parallelism up to the partition count; beyond that, extra consumers idle.
- Partition count therefore caps consumer parallelism, and repartitioning is an operational event with ordering consequences.
- Key-based partitioning puts all events for one entity on one partition, which gives per-entity ordering. Choose the key deliberately: keying by tenant gives tenant ordering but can create hot partitions for large tenants, a trade covered in [../11-saas-architecture/03-noisy-neighbour-fairness-and-scale.md](../11-saas-architecture/03-noisy-neighbour-fairness-and-scale.md).

## Retention, compaction and replay

- **Time or size retention** keeps a window of history; replay is possible inside it. Retention must be longer than your longest plausible consumer outage, or a consumer that is down past the window silently loses data.
- **Log compaction** retains the latest value for each message key and discards older ones, which turns the log into a changelog you can replay to rebuild a table, and is the mechanism behind "the log is the source of truth" designs. Two caveats from the same documentation: compaction timing is not deterministic, so a topic can briefly hold more than one record for a key, and a deleted key needs a tombstone rather than an absence.

## Choosing, briefly

- Need work distribution and simple retries: a queue.
- Need replay, ordering per key, or multiple independent readers: a log.
- Need fan-out to many subscribers with independent failure: pub/sub topics.

Most estates end up with two of the three, and the cost is operational. Fewer brokers, better understood, beats a menu.

## Sources

- [Apache Kafka documentation](https://kafka.apache.org/documentation/), Apache Software Foundation. Further reading on partitions, retention, compaction and transactions; the page did not render for automated reading on 2026-12-14, so the mechanics above are cited to the Confluent consumer guide, which was read.
- [Kafka consumer guide](https://docs.confluent.io/platform/current/clients/consumer.html), Confluent. Supports: consumer groups, offsets, rebalancing, fetching from a log position.
- [Exactly-once semantics in Kafka](https://www.confluent.io/blog/exactly-once-semantics-are-possible-heres-how-apache-kafka-does-it/), Confluent. Supports: the scope of exactly-once guarantees.
- [Asynchronous messaging technology choices](https://learn.microsoft.com/en-us/azure/architecture/guide/technology-choices/messaging), Microsoft. Supports: broker comparison and selection.
- [Publisher-Subscriber pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/publisher-subscriber), Microsoft. Supports: publish-subscribe delivery to decoupled consumers.
- [Enterprise Integration Patterns: messaging](https://www.enterpriseintegrationpatterns.com/patterns/messaging/toc.html), Hohpe and Woolf. Supports: pattern names for messaging models and routing.

## Related

- [02-transactional-outbox-and-cdc.md](02-transactional-outbox-and-cdc.md)
- [04-idempotency-ordering-and-poison-messages.md](04-idempotency-ordering-and-poison-messages.md)
- [../07-enterprise-architecture/02-integration-styles-and-patterns.md](../07-enterprise-architecture/02-integration-styles-and-patterns.md)

## Related skills

- [`event-driven-architecture`](../../skills/software-design/event-driven-architecture/SKILL.md)
- [`reliable-messaging`](../../skills/software-design/reliable-messaging/SKILL.md)
- [`azure-messaging-integration`](../../skills/cloud/microsoft/azure/azure-messaging-integration/SKILL.md)
- [`distributed-systems-fundamentals`](../../skills/software-design/distributed-systems-fundamentals/SKILL.md)
