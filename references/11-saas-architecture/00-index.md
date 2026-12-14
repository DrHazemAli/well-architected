---
title: SaaS Architecture and Multitenancy
folder: 11-saas-architecture
order: 11
audience: [architect, engineer, product owner]
sources_verified: 2026-12-14
---

# 11 - SaaS Architecture and Multitenancy

Multitenancy is a set of explicit decisions about what is shared and what is isolated (data, compute, identity, network), made per tier, with the cost and the failure containment consequences written down.

## What is in this folder

| File | Question it answers |
|---|---|
| [01-tenancy-models-and-isolation.md](01-tenancy-models-and-isolation.md) | What can be shared, what must be isolated, and for which tenant tier? |
| [02-identity-routing-and-tenant-context.md](02-identity-routing-and-tenant-context.md) | How does every request know which tenant it serves, safely? |
| [03-noisy-neighbour-fairness-and-scale.md](03-noisy-neighbour-fairness-and-scale.md) | What stops one tenant from degrading everyone else? |
| [04-metering-billing-and-tenant-lifecycle.md](04-metering-billing-and-tenant-lifecycle.md) | How do you measure usage, bill for it, and retire a tenant cleanly? |

Diagram: [assets/tenancy-models.svg](assets/tenancy-models.svg) compares pooled, bridge and silo models across data, compute and cost.

## The two questions that organise everything

1. **What is the blast radius of one tenant's failure or compromise?** That answer sets the isolation floor.
2. **What does one tenant cost to serve, and how does that change at 10x tenants?** That answer sets the sharing ceiling.

Everything else in this folder is the engineering between those two.

## Related folders

- The published SaaS guidance: [../01-well-architected-foundations/01-the-well-architected-pillars.md](../01-well-architected-foundations/01-the-well-architected-pillars.md)
- Per-tenant consistency: [../10-count-reconciliation/01-consistency-models-for-counters-and-ledgers.md](../10-count-reconciliation/01-consistency-models-for-counters-and-ledgers.md)
- Tenant isolation as a security control: [../12-security-and-zero-trust/03-application-and-api-security-controls.md](../12-security-and-zero-trust/03-application-and-api-security-controls.md)

## Related skills

- [`multi-tenancy-architecture`](../../skills/software-design/multi-tenancy-architecture/SKILL.md)
- [`saas-platforms`](../../skills/domain-applications/saas-platforms/SKILL.md)
- [`capacity-planning`](../../skills/mission-critical/capacity-planning/SKILL.md)
