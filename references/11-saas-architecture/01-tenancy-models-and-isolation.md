---
title: Tenancy Models and Isolation
folder: 11-saas-architecture
order: 1
sources_verified: 2026-12-14
---

# Tenancy Models and Isolation

Choose the isolation per dimension (data, compute, identity, network) and per tenant tier, because the honest answer is usually a mix rather than one model applied everywhere.

> **The principle I use here.** Tenant identity is an authority boundary, not a query filter. A missing predicate is a breach, not a bug. See [Capability-scoped authorization](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/cybersecurity/03-capability-scoped-authorization.md).

## The models

| Model | Data | Compute | Cost per tenant | Blast radius |
|---|---|---|---|---|
| Pooled (shared everything) | Shared tables with a tenant key | Shared app and database | Lowest | Highest |
| Bridge (shared app, isolated data) | Schema or database per tenant | Shared app, per-tenant data store | Medium | Medium |
| Silo (dedicated deployment) | Dedicated database | Dedicated app instances | Highest | Lowest |

Azure's tenancy guidance starts from the question every SaaS team faces: how much is shared between tenants. It states plainly that avoiding all sharing becomes expensive as the business scales, so the model is a trade-off rather than a purity test. AWS's SaaS Lens applies the same idea to its own pillars. Azure also documents deployment stamps as the unit that bounds a group of tenants to one stack, which is how a pooled model gets a blast-radius limit.

## Isolate by dimension, not by slogan

| Dimension | Pooled | Isolated | Deciding factor |
|---|---|---|---|
| Data | Tenant id column, row-level security | Schema or database per tenant | Regulation, contractual terms, blast radius |
| Compute | Shared instances | Dedicated instances or pods | Noisy neighbour risk, tier promise |
| Identity | Shared identity provider, tenant claim | Per-tenant identity provider or domain | Enterprise SSO requirements |
| Network | Shared ingress and egress | Dedicated endpoints or private link | Data residency, enterprise security review |
| Keys | Shared key with per-tenant data keys | Per-tenant key management | Crypto-shredding, BYOK contracts |
| Noise | Quotas and rate limits | Dedicated capacity | Whether a tier promises performance |

A very common and defensible configuration: pooled data with row-level security for the standard tier, schema-per-tenant for enterprise, and per-tenant keys for regulated customers.

## Data isolation in a pooled model

If you share tables, three controls are non-negotiable:

1. **A tenant column on every tenant-owned table**, part of every index and every unique constraint.
2. **Enforcement in the data layer**, not only in the query builder: row-level security policies, or a repository layer that refuses a query without a tenant predicate. A single forgotten `WHERE` is a cross-tenant data breach.
3. **Tenant-scoped tests** that attempt cross-tenant access and expect failure, run in CI, not in a security review.

For PostgreSQL, row-level security with a session variable set per connection is the documented mechanism; for SQL Server, the equivalent is row-level security with a security predicate. Both require that the connection's tenant context cannot be spoofed by the application layer alone.

## Migration between models

Design the pooled model so a tenant can be moved to a silo later: tenant id on every row, per-tenant export queries, and no cross-tenant joins in application code. Moving a tenant then becomes an export, an import and a routing change rather than a rewrite. This is the same expand-and-contract thinking as [../06-modular-monolith-blueprint/04-extraction-path-to-services.md](../06-modular-monolith-blueprint/04-extraction-path-to-services.md).

## What to write in the decision record

```
Tenant tiers: standard (pooled data, shared compute), enterprise (schema per tenant), regulated (silo, per-tenant key)
Data isolation control: RLS on all tenant tables, tenant claim in connection context, cross-tenant test suite
Blast radius accepted: standard tier shares a database; a corrupted index affects all standard tenants
Cost model: shared infrastructure amortised per active tenant; silo priced per tenant
Revisit when: an enterprise contract requires data residency, or pooled tier p95 exceeds target under multi-tenant load
```

## Sources

- [Tenancy models for a multitenant solution](https://learn.microsoft.com/en-us/azure/architecture/guide/multitenant/considerations/tenancy-models), Microsoft. Supports: pooled, bridge and silo models and their properties.
- [Multitenant SaaS solution architecture](https://learn.microsoft.com/en-us/azure/architecture/guide/saas-multitenant-solution-architecture/), Microsoft. Supports: end-to-end SaaS architecture concerns.
- [Deployment Stamps pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/deployment-stamp), Microsoft. Supports: bounding a tenant group to one stack.
- [Azure Architecture Center patterns](https://learn.microsoft.com/en-us/azure/architecture/patterns/), Microsoft. Supports: sharding and data partitioning for per-tenant stores.
- [SaaS Lens, AWS Well-Architected](https://docs.aws.amazon.com/wellarchitected/latest/saas-lens/saas-lens.html), AWS. Supports: SaaS-specific pillar guidance, tenancy and isolation.

## Related

- [02-identity-routing-and-tenant-context.md](02-identity-routing-and-tenant-context.md)
- [03-noisy-neighbour-fairness-and-scale.md](03-noisy-neighbour-fairness-and-scale.md)
- [../12-security-and-zero-trust/03-application-and-api-security-controls.md](../12-security-and-zero-trust/03-application-and-api-security-controls.md)

## Related skills

- [`multi-tenancy-architecture`](../../skills/software-design/multi-tenancy-architecture/SKILL.md)
- [`saas-platforms`](../../skills/domain-applications/saas-platforms/SKILL.md)
- [`architecture-patterns`](../../skills/software-design/architecture-patterns/SKILL.md)
- [`azure-landing-zones`](../../skills/cloud/microsoft/azure/azure-landing-zones/SKILL.md)
