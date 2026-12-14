---
title: Folder Map and Reading Paths
kind: navigation
compiled: 2026-12-14
---

# Folder Map and Reading Paths

These notes have a spine and three branches. The spine is the vocabulary: frameworks, quality attributes, style selection and decision records. The branches apply that vocabulary to code, to systems, and to production.

![Fourteen folders at a glance](assets/map.svg)

## Dependency map

```
01 foundations (pillars, attributes, styles, ADRs)
 |-- 02 clean code ---- 03 clean architecture ---- 04 dependency injection
 |                         |                          |
 |                         v                          v
 |                      05 domain-driven design --- 06 modular monolith
 |                         |                          |
 |                         v                          v
 |                      07 enterprise architecture -- 08 CQRS read models
 |                                                    |
 |                                                    v
 |                                       09 messaging --- 10 count reconciliation
 |
 |-- 11 SaaS architecture --- 12 security and zero trust
 |-- 13 reliability and observability --- 14 scale and performance
```

Reading the arrows as "is used by" is accurate for the left column and for 09 to 10. Folders 11 to 14 are cross-cutting: they consume the earlier material and apply it to tenancy, security, reliability and load.

## Three reading paths

### Path A: architect or principal engineer (about 6 hours)

| Order | Folder | Why |
|---|---|---|
| 1 | [01 foundations](01-well-architected-foundations/00-index.md) | Shared vocabulary and the review machinery |
| 2 | [03 clean architecture](03-clean-architecture/00-index.md) | The dependency rule everything else respects |
| 3 | [05 DDD](05-domain-driven-design/00-index.md) | Boundaries and aggregates: where modules come from |
| 4 | [06 modular monolith](06-modular-monolith-blueprint/00-index.md) | Turning boundaries into a deployable |
| 5 | [07 enterprise architecture](07-enterprise-architecture/00-index.md) | Integration contracts and guardrails |
| 6 | [11 SaaS](11-saas-architecture/00-index.md) | Tenancy as an architectural dimension |
| 7 | [01 reviews](01-well-architected-foundations/04-architecture-reviews-scorecards-and-adrs.md) | Run the review, write the record |

### Path B: engineer joining a codebase (about 4 hours)

| Order | Folder | Why |
|---|---|---|
| 1 | [02 clean code](02-clean-code/00-index.md) | How code is expected to read here |
| 2 | [04 dependency injection](04-dependency-injection/00-index.md) | How objects are wired, and the traps |
| 3 | [03 clean architecture](03-clean-architecture/00-index.md) | Which layer a change belongs in |
| 4 | [02 testing](02-clean-code/04-testing-strategy-and-test-design.md) | What a test should prove |
| 5 | [09 messaging](09-event-driven-messaging/00-index.md) | What happens to work that leaves the request |
| 6 | [08 CQRS](08-cqrs-read-models/00-index.md) | Why the list screen reads a different table |

### Path C: reliability and security (about 5 hours)

| Order | Folder | Why |
|---|---|---|
| 1 | [13 SLOs](13-reliability-and-observability/01-slos-error-budgets-and-alerting.md) | What is promised and how it is measured |
| 2 | [13 resilience](13-reliability-and-observability/02-resilience-patterns-and-failure-containment.md) | How failure is bounded |
| 3 | [13 telemetry](13-reliability-and-observability/03-observability-and-telemetry.md) | The evidence you need at 2am |
| 4 | [12 security](12-security-and-zero-trust/00-index.md) | Trust boundaries, identity, API controls, supply chain |
| 5 | [10 reconciliation](10-count-reconciliation/00-index.md) | The numbers that drift when reliability fails |
| 6 | [14 scale](14-scale-and-performance/00-index.md) | Capacity, queues, backpressure |

## Cross-folder links

The chapters cross-reference each other on purpose. These are the hubs.

| Hub | Linked from | Links to |
|---|---|---|
| [01/02 quality attributes](01-well-architected-foundations/02-quality-attributes-and-tradeoffs.md) | every folder's tradeoff discussion | 08, 10, 13, 14 |
| [03/01 dependency rule](03-clean-architecture/01-the-dependency-rule-and-layers.md) | 02, 04, 06, 07 | 04, 05, 06 |
| [04/02 lifetimes](04-dependency-injection/02-lifetimes-scopes-and-captive-dependencies.md) | 06, 11 | 11, 13 |
| [05/02 aggregates](05-domain-driven-design/02-aggregates-invariants-and-consistency.md) | 08, 10 | 08, 09, 10 |
| [06/04 extraction](06-modular-monolith-blueprint/04-extraction-path-to-services.md) | 02, 07, 11 | 09, 10 |
| [09/02 outbox](09-event-driven-messaging/02-transactional-outbox-and-cdc.md) | 06, 08, 10, 11 | 08, 10 |
| [10/03 reconciliation](10-count-reconciliation/03-reconciliation-design-and-drift-detection.md) | 02, 06, 08, 09, 11 | 08, 13 |
| [12/02 identity](12-security-and-zero-trust/02-identity-authorization-and-zero-trust.md) | 03, 07, 11 | 11, 13 |

## Topic index

Where to look for a specific question:

| Question | File |
|---|---|
| What are the pillars, and how do the vendors differ? | [01/01](01-well-architected-foundations/01-the-well-architected-pillars.md) |
| How do I make a requirement measurable? | [01/02](01-well-architected-foundations/02-quality-attributes-and-tradeoffs.md) |
| Monolith, modular monolith or services? | [01/03](01-well-architected-foundations/03-architecture-styles-and-selection.md), [06/01](06-modular-monolith-blueprint/01-why-modular-monolith-first.md) |
| How do I record a decision? | [01/04](01-well-architected-foundations/04-architecture-reviews-scorecards-and-adrs.md) |
| Where does a business rule belong? | [03/03](03-clean-architecture/03-use-cases-and-application-boundaries.md), [05/02](05-domain-driven-design/02-aggregates-invariants-and-consistency.md) |
| Why does my singleton hold a scoped service? | [04/02](04-dependency-injection/02-lifetimes-scopes-and-captive-dependencies.md) |
| How do I stop boundaries eroding? | [03/04](03-clean-architecture/04-enforcing-boundaries-fitness-functions.md), [06/03](06-modular-monolith-blueprint/03-enforcing-module-boundaries.md) |
| How do two contexts talk without merging? | [05/03](05-domain-driven-design/03-context-mapping-and-integration-contracts.md), [07/02](07-enterprise-architecture/02-integration-styles-and-patterns.md) |
| When is CQRS worth it? | [08/01](08-cqrs-read-models/01-cqrs-fundamentals.md), [08/04](08-cqrs-read-models/04-cqrs-failure-modes-and-cost.md) |
| How do I publish an event with the database commit? | [09/02](09-event-driven-messaging/02-transactional-outbox-and-cdc.md) |
| Why do counters drift, and how do I find it? | [10/01](10-count-reconciliation/01-consistency-models-for-counters-and-ledgers.md), [10/03](10-count-reconciliation/03-reconciliation-design-and-drift-detection.md) |
| How do I keep tenants isolated? | [11/01](11-saas-architecture/01-tenancy-models-and-isolation.md), [11/02](11-saas-architecture/02-identity-routing-and-tenant-context.md) |
| What do I check before trusting a token? | [12/02](12-security-and-zero-trust/02-identity-authorization-and-zero-trust.md) |
| What should page me? | [13/01](13-reliability-and-observability/01-slos-error-budgets-and-alerting.md) |
| How much capacity do I need? | [14/01](14-scale-and-performance/01-capacity-estimation-and-latency-numbers.md) |
