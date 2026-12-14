---
title: API Gateways, BFFs and Anti-Corruption Layers
folder: 07-enterprise-architecture
order: 3
sources_verified: 2026-12-14
---

# API Gateways, BFFs and Anti-Corruption Layers

Put one controlled door in front of your services, give each client type its own small adapter behind it, and translate every foreign model at the boundary instead of letting it leak inward.

> **The principle I use here.** The edge is a translation boundary, not a second domain. A BFF that owns business rules is a distributed monolith. See [Boundary-first system design](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/engineering/01-boundary-first-system-design.md).

## The API gateway

The API gateway pattern puts a single entry point in front of a set of services, handling the concerns that are identical for every caller: routing, authentication and token validation, rate limiting and quotas, TLS termination, request logging, and sometimes response aggregation. The alternative, letting clients call every service directly, moves those concerns into every client and exposes the internal topology as a public contract.

Responsibilities that belong in a gateway:

- Authentication, and passing a verified identity inward.
- Authorization at the route level (coarse), not the domain rule level (fine).
- Rate limiting and quota enforcement, per client and per tenant.
- Routing and version routing, including canary splits.
- Request and response logging with correlation ids.

Responsibilities that do not:

- Business rules. A gateway that computes prices or applies discounts is a service in denial.
- Data joins across services for every client, which couples the gateway to every schema.
- Long-running orchestration. That is a workflow concern, not an edge concern.

## The Backend for Frontend

Sam Newman's BFF pattern addresses the case where several client types (web, mobile, partner API) need different shapes from the same services. Instead of one gateway that satisfies everyone badly, each client type gets its own small backend that aggregates and shapes calls for that client. Azure documents the same pattern, including the tradeoff: more deployables, and the risk of duplicated logic if the BFFs drift.

The rule that keeps BFFs honest: a BFF may aggregate, shape and cache, but it must not own domain decisions. If two BFFs need the same business rule, the rule belongs in a service.

## The anti-corruption layer

Any time you integrate with a system whose model you do not control (a legacy core, a vendor API, a partner feed), put an anti-corruption layer between it and your domain: a port in your terms, an adapter that calls the foreign system, and an explicit mapper. The mapper is where you handle the semantics the vendor does not share with you: different units, different identifiers, status codes that mean three things, and fields that are sometimes absent.

The ACL is also the place to absorb vendor change. When the vendor renames a field, the mapper changes and your domain does not. Without it, a vendor release becomes a domain refactor.

## Putting them together

```
client -> gateway (auth, quota, routing) -> BFF (shaping) -> services -> ACL -> legacy / vendor
```

Each hop has one job. When someone proposes adding a second job to a hop, ask which contract it belongs to.

## Operational notes

- **Correlation ids** must be created at the edge and propagated on every hop, including asynchronous ones.
- **Timeout budgets** must shrink as you go inward: if the edge allows 3 seconds, the BFF gets 2.5 and each service gets less. Independent 3-second timeouts multiply into a 12-second worst case.
- **Rate limits** belong at the edge and at the tenant level, with a documented response when exceeded (HTTP 429 with a retry hint).
- **Versioning** belongs in the contract, not the URL alone; publish a deprecation window and a consumer list.

## Sources

- [API gateway pattern](https://microservices.io/patterns/apigateway.html), microservices.io. Supports: gateway responsibilities and rationale.
- [Gateway Routing pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/gateway-routing), Microsoft. Supports: route-level concerns at the edge.
- [Backends for Frontends](https://samnewman.io/patterns/architectural/bff/), Sam Newman. Supports: BFF intent and tradeoffs.
- [Backends for Frontends pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/backends-for-frontends), Microsoft. Supports: a backend per client experience.
- [Anti-corruption layer pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/anti-corruption-layer), Microsoft. Supports: ACL structure.
## Related

- [02-integration-styles-and-patterns.md](02-integration-styles-and-patterns.md)
- [../12-security-and-zero-trust/03-application-and-api-security-controls.md](../12-security-and-zero-trust/03-application-and-api-security-controls.md)
- [../11-saas-architecture/02-identity-routing-and-tenant-context.md](../11-saas-architecture/02-identity-routing-and-tenant-context.md)

## Related skills

- [`api-design`](../../skills/software-design/api-design/SKILL.md)
- [`enterprise-integration-patterns`](../../skills/enterprise-architecture/enterprise-integration-patterns/SKILL.md)
- [`api-evolution`](../../skills/software-design/api-evolution/SKILL.md)
- [`clean-architecture`](../../skills/software-design/clean-architecture/SKILL.md)
