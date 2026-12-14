---
title: The Well-Architected Pillars, Side by Side
folder: 01-well-architected-foundations
order: 1
sources_verified: 2026-12-14
---

# The Well-Architected Pillars, Side by Side

Three hyperscalers publish a review framework and they agree on the fundamentals. I use the Azure framework as my working lens because it is the stack I review against, then map AWS and Google Cloud onto it. The vocabulary transfers; the questions do not change much.

> **The principle I use here.** A framework is a question bank, not a verdict. The decision still has to be evidence about this workload. See [Evidence-driven architecture decisions](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/engineering/05-evidence-driven-architecture-decisions.md).

## Azure Well-Architected Framework

Azure describes its framework as "a set of quality-driven tenets, architectural decision points, and review tools". It publishes five pillars, with these stated intents:

| Pillar | Stated intent (paraphrased) |
|---|---|
| Reliability | Meet uptime and recovery targets through redundancy and resiliency |
| Security | Protect the workload, keeping confidentiality and data integrity |
| Cost optimization | Keep spend within budget at organizational, architectural and tactical levels |
| Operational excellence | Reduce production issues through observability and automation |
| Performance efficiency | Adjust to demand through horizontal scaling and pre-production testing |

One part of the Azure structure is worth copying into any review: the design areas under each pillar, which turn a principle into a concrete design review. The framework also groups its material by workload (SaaS, mission-critical, AI, HPC), which is where most of the useful questions live.

## AWS Well-Architected Framework

The AWS framework states its own purpose plainly: it exists to help you understand the pros and cons of architectural decisions, to measure an architecture against best practices and to identify improvements. It also says the review is "a constructive conversation about architectural decisions" and explicitly not an audit. That sentence sets the tone for every review you run: the output is a decision, not a compliance verdict.

Six pillars:

| Pillar | What it is for |
|---|---|
| Operational excellence | Running, observing and improving workloads, and automating change |
| Security | Protecting data, systems and assets |
| Reliability | Recovering from failure and meeting demand |
| Performance efficiency | Using resources efficiently as demand changes |
| Cost optimization | Delivering business value at the lowest price point |
| Sustainability | Reducing the environmental impact of workloads |

The framework also ships lenses: workload-specific extensions such as the [SaaS Lens](https://docs.aws.amazon.com/wellarchitected/latest/saas-lens/saas-lens.html), which applies the same pillars to multi-tenant delivery.

## Google Cloud Well-Architected Framework

Google publishes six pillars (security, reliability, performance, cost, operations, sustainability) plus cross-pillar "perspectives" for a technology, domain or sector. The perspective idea is the useful part: the same pillar principle produces different recommendations in financial services than in media, because regulation changes what "reliable" is allowed to mean. Google's own example is a financial-services disaster recovery strategy shaped by data residency, which changes region choice and therefore recovery objectives.

## Mapping the three

| Concern | Azure | AWS | Google |
|---|---|---|---|
| Run and improve the system | Operational excellence | Operational excellence | Operations |
| Protect the system | Security | Security | Security |
| Survive failure | Reliability | Reliability | Reliability |
| Perform under load | Performance efficiency | Performance efficiency | Performance |
| Spend well | Cost optimization | Cost optimization | Cost |
| Environmental impact | (not a pillar) | Sustainability | Sustainability |
| Industry or technology overlay | Design areas and workload guides | Lens | Perspective |

The frameworks agree on five concerns, so a design that satisfies one usually satisfies the others on those five. The overlays differ in kind: Azure adds design areas, AWS adds workload lenses, Google adds sector perspectives. If your product is multi-tenant, in a regulated sector, or AI-heavy, the overlay is where the useful questions live, not the pillar list.

## Using the frameworks

1. Pick the framework your organization already reports against, so reviews are comparable quarter to quarter. For most Microsoft shops that is the Azure framework.
2. Keep a one-page mapping like the table above so a question phrased in another vendor's vocabulary still gets answered.
3. Treat the pillar pages as question banks, not checklists. A review that produces twenty ticked boxes and no decision has failed.
4. Record the outcome as a decision record, per [04-architecture-reviews-scorecards-and-adrs.md](04-architecture-reviews-scorecards-and-adrs.md).

## Sources

- [Azure Well-Architected Framework](https://learn.microsoft.com/en-us/azure/well-architected/), Microsoft. Supports: quality-driven tenets, five pillars and their stated intents, technical design areas and workload guides.
- [AWS Well-Architected Framework](https://docs.aws.amazon.com/wellarchitected/latest/framework/welcome.html), Amazon Web Services. Supports: purpose, review-not-audit framing, six pillars.
- [Operational excellence pillar](https://docs.aws.amazon.com/wellarchitected/latest/operational-excellence-pillar/welcome.html), [Security pillar](https://docs.aws.amazon.com/wellarchitected/latest/security-pillar/welcome.html), [Reliability pillar](https://docs.aws.amazon.com/wellarchitected/latest/reliability-pillar/welcome.html), [Performance efficiency pillar](https://docs.aws.amazon.com/wellarchitected/latest/performance-efficiency-pillar/welcome.html), [Cost optimization pillar](https://docs.aws.amazon.com/wellarchitected/latest/cost-optimization-pillar/welcome.html), [Sustainability pillar](https://docs.aws.amazon.com/wellarchitected/latest/sustainability-pillar/sustainability-pillar.html), AWS. Supports: the pillar names and their design principles.
- [AWS SaaS Lens](https://docs.aws.amazon.com/wellarchitected/latest/saas-lens/saas-lens.html), AWS. Supports: the SaaS-specific review questions.
- [Google Cloud Well-Architected Framework](https://cloud.google.com/architecture/framework), Google Cloud. Supports: six pillars, perspectives, financial-services example.

## Related

- [02-quality-attributes-and-tradeoffs.md](02-quality-attributes-and-tradeoffs.md)
- [04-architecture-reviews-scorecards-and-adrs.md](04-architecture-reviews-scorecards-and-adrs.md)
- [../11-saas-architecture/01-tenancy-models-and-isolation.md](../11-saas-architecture/01-tenancy-models-and-isolation.md)

## Related skills

- [`azure-well-architected`](../../skills/cloud/microsoft/azure/azure-well-architected/SKILL.md)
- [`architecture-patterns`](../../skills/software-design/architecture-patterns/SKILL.md)
- [`architecture-governance`](../../skills/enterprise-architecture/architecture-governance/SKILL.md)
