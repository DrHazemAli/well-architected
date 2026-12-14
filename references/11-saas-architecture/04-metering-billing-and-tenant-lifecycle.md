---
title: Metering, Billing and Tenant Lifecycle
folder: 11-saas-architecture
order: 4
sources_verified: 2026-12-14
---

# Metering, Billing and Tenant Lifecycle

Metering is a data pipeline with money attached: it needs deduplication, a defined billable unit, an auditable aggregation and a reconciliation against what the payment provider actually charged.

> **The principle I use here.** A bill is an evidence trail, not a counter. Meter the event, reconcile the total, and keep the audit. See [Evidence-driven architecture decisions](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/engineering/05-evidence-driven-architecture-decisions.md).

## The metering pipeline

```
usage event -> validate -> dedupe -> store raw -> aggregate per period -> price -> invoice -> payment -> reconcile
```

Each stage has a known failure and a known control:

| Stage | Failure | Control |
|---|---|---|
| Capture | Event lost when a service crashes | Emit through an outbox, per [../09-event-driven-messaging/02-transactional-outbox-and-cdc.md](../09-event-driven-messaging/02-transactional-outbox-and-cdc.md) |
| Dedupe | Retried event double-counts usage | Idempotency key per usage event, unique constraint |
| Raw storage | Cannot explain an invoice line | Keep raw usage for the contractual audit window |
| Aggregation | Late events land in the wrong period | Late-arrival policy: a defined grace window, then a credit note |
| Pricing | Rate changes apply retroactively | Versioned price book, effective dates |
| Invoicing | Invoice disagrees with usage | Pre-issue reconciliation against aggregates |
| Payment | Charge succeeds, invoice not marked paid | Webhook plus reconciliation, per [../10-count-reconciliation/03-reconciliation-design-and-drift-detection.md](../10-count-reconciliation/03-reconciliation-design-and-drift-detection.md) |

## Define the billable unit in writing

"Per API call" is not a definition. The billable unit needs: what counts (successful requests? including 4xx?), rounding (per thousand, per unit, minimums), aggregation window, timezone for period boundaries, and what happens on disputed usage. Write it in the contract and in the code, and make them agree by testing one against the other.

Stripe's usage-based billing documentation shows the mechanics of metered subscriptions and meter events; the pricing model is yours, the plumbing is theirs.

## What customers and auditors will ask

- **Show me the usage behind this invoice line.** This requires raw events keyed to the invoice period.
- **Why did this month cost more?** This requires per-tenant, per-metric trend data, not just a total.
- **We were charged for a period we were suspended.** This requires lifecycle events to be part of the billing record.
- **We need a credit note.** This requires the invoice to be immutable and corrections to be separate documents, the same principle as [../10-count-reconciliation/02-double-entry-ledgers-and-invariants.md](../10-count-reconciliation/02-double-entry-ledgers-and-invariants.md).

Design the schema so these four questions are queries, not investigations.

## Tenant lifecycle

| Stage | Engineering obligations |
|---|---|
| Signup | Idempotent provisioning, default quotas, trial state, no orphaned resources on retry |
| Trial to paid | Entitlement change without data migration; usage metering starts at a defined instant |
| Upgrade or downgrade | Quota change, proration policy, no data loss on downgrade |
| Suspension | Revoke tokens, block writes, keep reads per contract, record the reason |
| Deletion | Export, verification, destruction of data and keys, evidence retained per policy |

If provisioning and deletion are only exercised by real signups and cancellations, defects in them surface first in production. Test them deliberately, with the same rigour as the checkout path, including a failure injected in the middle.

## Per-tenant cost visibility

You cannot price what you cannot measure. Track cost per tenant for the largest cost drivers (compute time, storage, egress, third-party API calls) and compare it against revenue per tenant. FinOps practice calls this unit economics, and in a SaaS business the tenant is the unit. Tenants whose cost exceeds their revenue are a product decision, not an accounting surprise, and the data has to exist before the decision is forced.

## Sources

- [Usage-based billing](https://docs.stripe.com/billing/subscriptions/usage-based), Stripe. Supports: metered subscriptions and usage records.
- [FinOps Framework](https://www.finops.org/framework/), FinOps Foundation. Supports: unit economics and cost allocation.
- [SaaS Lens, AWS Well-Architected](https://docs.aws.amazon.com/wellarchitected/latest/saas-lens/saas-lens.html), AWS. Supports: metering and billing guidance in SaaS.
- [Idempotent requests](https://docs.stripe.com/api/idempotent_requests), Stripe. Supports: idempotency for billing writes.
- [Transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html), microservices.io. Supports: the command writes state and message in one local transaction; a relay publishes from the outbox.
## Related

- [01-tenancy-models-and-isolation.md](01-tenancy-models-and-isolation.md)
- [../10-count-reconciliation/03-reconciliation-design-and-drift-detection.md](../10-count-reconciliation/03-reconciliation-design-and-drift-detection.md)
- [../01-well-architected-foundations/02-quality-attributes-and-tradeoffs.md](../01-well-architected-foundations/02-quality-attributes-and-tradeoffs.md)

## Related skills

- [`finops-cost-engineering`](../../skills/operations/finops-cost-engineering/SKILL.md)
- [`saas-platforms`](../../skills/domain-applications/saas-platforms/SKILL.md)
- [`e-commerce`](../../skills/domain-applications/e-commerce/SKILL.md)
- [`software-lifecycle`](../../skills/software-engineering/software-lifecycle/SKILL.md)
