---
title: Integration Styles and Patterns
folder: 07-enterprise-architecture
order: 2
sources_verified: 2026-12-14
---

# Integration Styles and Patterns

Choose the integration style from the coupling you can tolerate: shared data is cheapest to build and most expensive to change, messaging is the reverse, and request-response sits between them.

> **The principle I use here.** Every integration has a contract, an owner and a failure mode. If one is missing, the integration is unfinished. See [Contracts, invariants and state transitions](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/engineering/03-contracts-invariants-and-state-transitions.md).

## The four classic styles

Enterprise Integration Patterns (Hohpe and Woolf) names the styles that predate microservices and still describe most enterprise traffic:

| Style | Coupling | Use when | Main risk |
|---|---|---|---|
| File transfer | Lowest frequency, highest latency | Batch feeds, partners, legacy | No timeliness, no feedback |
| Shared database | Highest | Only when you cannot avoid it; common in legacy estates | Every schema change is a multi-team event |
| Remote procedure call (API) | Runtime | Caller needs an answer now | Cascading failure, latency coupling |
| Messaging | Temporal | Caller can proceed without the answer | Eventual consistency, ordering, duplicates |

The catalogue also documents the vocabulary that makes discussions precise: message channel, message router, content-based router, splitter, aggregator, translator, correlation identifier, idempotent receiver, dead letter channel, and the claim check for large payloads. Use these names in design reviews; they compress an argument into a word.

## Choosing between synchronous and asynchronous

Ask three questions:

1. **Does the caller need the result to continue?** If yes, request-response. If no, messaging.
2. **What happens if the callee is slow or down?** A synchronous call turns the callee's outage into the caller's outage unless you add timeouts, circuit breakers and fallbacks ([../13-reliability-and-observability/02-resilience-patterns-and-failure-containment.md](../13-reliability-and-observability/02-resilience-patterns-and-failure-containment.md)).
3. **How fresh must the consumer's view be?** If seconds of staleness are acceptable, asynchronous integration buys resilience and decoupling.

A common, defensible pattern: synchronous at the user-facing edge for responsiveness, asynchronous between back-end contexts for durability and decoupling.

## Contracts

Every integration needs three documented properties:

- **Schema**: the message or payload shape, versioned. Use a schema registry or a checked-in schema file, described with OpenAPI or AsyncAPI.
- **Semantics**: what the message means, including idempotency, ordering, and what a consumer must do on duplicate or late arrival.
- **Ownership**: who may change it, with what notice, and who is on call when it breaks.

An integration without these three is a shared secret between two teams, and it will be discovered during an incident.

## Reliable messaging, in one paragraph

At-least-once delivery plus idempotent consumers is the practical default. Producer-side, write to an outbox in the same transaction as the state change and relay from there. Consumer-side, deduplicate on a stable message id, keep processing idempotent, and send failures to a dead letter channel with enough context to replay. Ordering is only guaranteed per partition or per key, so design consumers to tolerate reordering across keys. Details and mechanisms are in [../09-event-driven-messaging/](../09-event-driven-messaging/00-index.md).

## Governance of the interface inventory

Keep a live inventory with one row per interface:

```
name | producer | consumers | style | contract location | version | owner | on-call | deprecation date
```

It is the cheapest artefact an enterprise architecture function can maintain, and it turns "who calls this" from a three-day investigation into a query.

## Anti-patterns

- **Shared database as integration.** Every consumer's query becomes part of the producer's API, and the producer can never change a column safely.
- **Chatty integration.** Hundreds of small calls per transaction, each with its own timeout budget.
- **Hidden coupling through configuration.** A URL or queue name hard-coded in five places is an interface with five owners.
- **No dead letter channel.** Poison messages block a queue and the failure looks like an outage of the consumer.

## Sources

- [Enterprise Integration Patterns: messaging patterns catalogue](https://www.enterpriseintegrationpatterns.com/patterns/messaging/toc.html), Hohpe and Woolf, read 2026-12-14. Supports: the four integration styles and the pattern names used in this chapter, each of which appears in the catalogue index.
- [Idempotent Receiver](https://www.enterpriseintegrationpatterns.com/patterns/messaging/IdempotentReceiver.html) and [Dead Letter Channel](https://www.enterpriseintegrationpatterns.com/patterns/messaging/DeadLetterChannel.html), Enterprise Integration Patterns. Supports: four classic styles and the pattern vocabulary (message channel, router, splitter, aggregator, translator,....
- [Asynchronous messaging](https://learn.microsoft.com/en-us/azure/architecture/guide/technology-choices/messaging), Microsoft. Supports: broker selection guidance.
- [Publisher-Subscriber pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/publisher-subscriber), Microsoft. Supports: publish-subscribe delivery to decoupled consumers.

## Related

- [03-api-gateways-bff-and-anti-corruption-layers.md](03-api-gateways-bff-and-anti-corruption-layers.md)
- [../09-event-driven-messaging/01-messaging-models-and-delivery-guarantees.md](../09-event-driven-messaging/01-messaging-models-and-delivery-guarantees.md)
- [../05-domain-driven-design/03-context-mapping-and-integration-contracts.md](../05-domain-driven-design/03-context-mapping-and-integration-contracts.md)

## Related skills

- [`enterprise-integration-patterns`](../../skills/enterprise-architecture/enterprise-integration-patterns/SKILL.md)
- [`service-communication`](../../skills/software-design/service-communication/SKILL.md)
- [`event-driven-architecture`](../../skills/software-design/event-driven-architecture/SKILL.md)
- [`azure-messaging-integration`](../../skills/cloud/microsoft/azure/azure-messaging-integration/SKILL.md)
