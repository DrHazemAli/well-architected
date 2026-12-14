---
title: Quality Attributes and Tradeoffs
folder: 01-well-architected-foundations
order: 2
sources_verified: 2026-12-14
---

# Quality Attributes and Tradeoffs

Every architectural decision buys one quality attribute with another. If a requirement cannot be measured, it cannot be traded, and a design that trades nothing has not been decided.

> **The principle I use here.** A quality attribute without a number is a wish. Make the trade measurable, or you have not decided anything. See [Evidence-driven architecture decisions](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/engineering/05-evidence-driven-architecture-decisions.md).

## Start from a measurable scenario

A quality attribute is not a wish ("the system must be scalable"). The Software Engineering Institute describes its Architecture Tradeoff Analysis Method as a method for evaluating software architectures against quality attribute goals, which is the useful framing: evaluation is against stated goals, not against taste. The scenario format used below is the common way of writing those goals down, so that a review attacks the hardest requirement first and a scenario forces a number into the conversation.

Weak: "Checkout must be reliable."
Usable: "When a payment provider returns a timeout, checkout either confirms or rejects within 4 seconds, never double-charges, and the reconciliation report shows the attempt."

The second version names a stimulus, a bound and a recovery artifact. You can test it, and you can trade against it.

## The attribute families worth naming

ISO/IEC 25010 defines a product quality model of named characteristics. The standard is paywalled and I do not reproduce its list; it is cited by number only. Use the attribute families below as the working checklist, so a review does not silently ignore maintainability while everyone argues about latency.

| Attribute | Measure that survives a review | Documented tactics |
|---|---|---|
| Reliability | Availability target, RTO, RPO, error rate under stated load | Retry, circuit breaker, bulkhead, health endpoint monitoring ([Azure patterns](https://learn.microsoft.com/en-us/azure/architecture/patterns/)) |
| Performance | p50 and p99 latency, throughput at a stated concurrency | Cache-aside, queue-based load leveling, sharding ([Azure patterns](https://learn.microsoft.com/en-us/azure/architecture/patterns/)) |
| Security | Threat model coverage, control set from OWASP ASVS, authz decisions per endpoint | See [../12-security-and-zero-trust/](../12-security-and-zero-trust/00-index.md) |
| Operability | Time to detect, time to restore, percentage of changes automated | See [../13-reliability-and-observability/](../13-reliability-and-observability/00-index.md) |
| Maintainability | Change lead time, defect escape rate, module coupling | See [../03-clean-architecture/04-enforcing-boundaries-fitness-functions.md](../03-clean-architecture/04-enforcing-boundaries-fitness-functions.md) |
| Cost | Cost per request or per tenant, unit economics | [FinOps Framework](https://www.finops.org/framework/) |

## Tradeoffs are the deliverable

Azure frames its pillars as "architectural decision points". The AWS framework opens by saying it helps you understand "the pros and cons of decisions". Both are telling you the same thing: the architecture is the set of trades, not the diagram.

Three trades recur often enough to name:

1. **Consistency against availability and latency.** Under a network partition you can keep answering or keep agreeing, not both. The PACELC formulation extends this: even without partitions you trade latency against consistency. See [../10-count-reconciliation/01-consistency-models-for-counters-and-ledgers.md](../10-count-reconciliation/01-consistency-models-for-counters-and-ledgers.md).
2. **Deployment independence against operational surface.** Microservices buy independent deploys and pay in network calls, partial failure, distributed tracing and versioning. Fowler's "microservice premium" warning is that the pattern only pays off once the team and the domain are complex enough to need it.
3. **Read performance against write simplicity.** Denormalised read models and caches buy latency and pay in staleness and rebuild cost. See [../08-cqrs-read-models/02-read-model-design-and-projections.md](../08-cqrs-read-models/02-read-model-design-and-projections.md).

## Make the trade visible in the artifact

For each significant requirement, record four lines:

```
Requirement:   checkout confirms or rejects within 4s under 200 rps
Chosen:        synchronous confirm with idempotency key, async reconciliation
Bought:        predictable UX, no double charge
Paid:          provider latency is on the critical path; needs a timeout budget
Revisit when:  provider p99 exceeds 1.5s, or reconciliation drift exceeds 0.01%
```

That block is short enough to keep and specific enough to audit. It also gives the next architect the trigger that should reopen the decision, which is the part most design documents leave out.

## Common failure modes

- Attribute lists with no numbers, so every option looks equally good.
- Optimising one attribute in isolation (usually latency) and discovering the cost in operability.
- Treating security and cost as review stages rather than design inputs.
- Reopening settled trades because nobody wrote down why they were settled.

## Sources

- [ISO/IEC 25010 quality model overview](https://iso25000.com/index.php/en/iso-25000-standards/iso-25010), ISO 25000 portal. Supports: characteristic families.
- [ATAM collection](https://www.sei.cmu.edu/library/architecture-tradeoff-analysis-method-collection/), Software Engineering Institute. Supports: scenario-based evaluation and utility trees.
- [Azure Architecture Center patterns](https://learn.microsoft.com/en-us/azure/architecture/patterns/), Microsoft. Supports: named tactics per attribute.
- [AWS Well-Architected Framework](https://docs.aws.amazon.com/wellarchitected/latest/framework/welcome.html), AWS. Supports: pros-and-cons framing.
- [Azure Well-Architected Framework](https://learn.microsoft.com/en-us/azure/well-architected/), Microsoft. Supports: decision-point framing.
- [PACELC paper (Abadi)](https://www.cs.umd.edu/~abadi/papers/abadi-pacelc.pdf). Supports: latency-consistency tradeoff beyond partitions.
- [Microservice Premium](https://martinfowler.com/bliki/MicroservicePremium.html), Martin Fowler. Supports: the cost side of service decomposition.
- [FinOps Framework](https://www.finops.org/framework/), FinOps Foundation. Supports: unit economics as a quality measure.

## Related

- [01-the-well-architected-pillars.md](01-the-well-architected-pillars.md)
- [04-architecture-reviews-scorecards-and-adrs.md](04-architecture-reviews-scorecards-and-adrs.md)
- [../14-scale-and-performance/01-capacity-estimation-and-latency-numbers.md](../14-scale-and-performance/01-capacity-estimation-and-latency-numbers.md)

## Related skills

- [`requirements-clarification`](../../skills/software-engineering/requirements-clarification/SKILL.md)
- [`architecture-patterns`](../../skills/software-design/architecture-patterns/SKILL.md)
- [`system-design`](../../skills/software-design/system-design/SKILL.md)
- [`finops-cost-engineering`](../../skills/operations/finops-cost-engineering/SKILL.md)
