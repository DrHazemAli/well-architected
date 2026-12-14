---
title: Context Mapping and Integration Contracts
folder: 05-domain-driven-design
order: 3
sources_verified: 2026-12-14
---

# Context Mapping and Integration Contracts

A context map names the relationship between two models and the power balance between their teams, so the integration cost is visible before it is built.

> **The principle I use here.** Integration is a contract with an owner and a failure mode. A shared database is neither. See [Contracts, invariants and state transitions](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/engineering/03-contracts-invariants-and-state-transitions.md).

## The mapping patterns

The context-mapping vocabulary, as the InfoQ article listed below sets it out, gives you a small set of relationship types:

| Pattern | Relationship | Use when |
|---|---|---|
| Shared kernel | Two contexts share a small, jointly owned model | The shared part is genuinely stable and both teams can change it together |
| Customer / supplier | Downstream depends on upstream, with negotiated priorities | There is a real planning relationship between teams |
| Conformist | Downstream adopts upstream's model as-is | Upstream will not change and translation is not worth it |
| Anti-corruption layer | Downstream translates upstream into its own model | Upstream's model is legacy, external, or semantically wrong for you |
| Open host service | Upstream publishes a stable protocol for many consumers | Many downstreams need the same capability |
| Published language | A documented, shared format (schema, event contract) | Cross-organization or long-lived integration |
| Separate ways | No integration | The cost of coupling exceeds the value |

Two of these do most of the work in practice. The anti-corruption layer keeps a legacy or third-party model out of your domain, and the published language keeps an integration from becoming a shared database.

## Contracts, not shared tables

The failure mode this pattern prevents is the shared database: two contexts read and write the same tables, and every schema change becomes a cross-team negotiation with no owner. The documented alternatives are an API (synchronous) or a published event (asynchronous), each with a versioned contract:

- **Synchronous**: versioned HTTP or gRPC API, described by OpenAPI or protobuf, with explicit error semantics.
- **Asynchronous**: published events with a schema registry or a documented schema, an explicit compatibility policy, and idempotent consumers.

Both need the same three properties: a named owner, a versioning rule, and a deprecation window.

## Writing the anti-corruption layer

An ACL is a translation layer with four parts:

1. **A port** in your domain terms (`ICreditBureau`), not in the upstream's terms.
2. **An adapter** that calls the upstream client.
3. **A mapper** that converts upstream payloads into your value objects, handling missing fields, different units, different currencies, and upstream's error codes.
4. **A test** that pins the mapping against recorded upstream payloads, so a change upstream shows up as a test failure rather than a production surprise.

Keep the mapper dumb and explicit. Clever reflection-based mapping hides the semantic decisions, and those decisions are the whole point of the layer.

## Compatibility policy for events

Publish the rule with the schema:

- Additive changes (new optional fields) are backward compatible.
- Renaming or removing a field requires a new event version and a migration window.
- Consumers must ignore unknown fields and tolerate absence of optional ones.
- Every event carries a schema version and a stable identifier for deduplication.

The mechanics of delivery, ordering and deduplication are in [../09-event-driven-messaging/04-idempotency-ordering-and-poison-messages.md](../09-event-driven-messaging/04-idempotency-ordering-and-poison-messages.md).

## The map itself

Draw the contexts, then label each edge with the pattern and the direction of dependency. Two lines per edge are enough:

```
Billing -> Payments : customer/supplier, synchronous API, owner: payments team
Billing -> LegacyCRM : anti-corruption layer, nightly batch, retire by 2027-Q2
```

A map without owners and dates is a diagram. With them, it is a plan.

## Sources

- *Domain-Driven Design*, Eric Evans, 2003. Book: context mapping patterns.
- [DDD context mapping](https://www.infoq.com/articles/ddd-contextmapping/), InfoQ. Supports: the pattern catalogue and its use.
- [Anti-corruption layer pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/anti-corruption-layer), Microsoft. Supports: ACL structure and intent.
- [OpenAPI Specification](https://spec.openapis.org/oas/latest.html), OpenAPI Initiative. Supports: API contract format.
- [AsyncAPI documentation](https://www.asyncapi.com/docs), AsyncAPI Initiative. Supports: event contract format.

## Related

- [01-ubiquitous-language-and-bounded-contexts.md](01-ubiquitous-language-and-bounded-contexts.md)
- [../07-enterprise-architecture/03-api-gateways-bff-and-anti-corruption-layers.md](../07-enterprise-architecture/03-api-gateways-bff-and-anti-corruption-layers.md)
- [../09-event-driven-messaging/01-messaging-models-and-delivery-guarantees.md](../09-event-driven-messaging/01-messaging-models-and-delivery-guarantees.md)

## Related skills

- [`strategic-ddd`](../../skills/enterprise-architecture/strategic-ddd/SKILL.md)
- [`enterprise-integration-patterns`](../../skills/enterprise-architecture/enterprise-integration-patterns/SKILL.md)
- [`api-design`](../../skills/software-design/api-design/SKILL.md)
- [`service-communication`](../../skills/software-design/service-communication/SKILL.md)
