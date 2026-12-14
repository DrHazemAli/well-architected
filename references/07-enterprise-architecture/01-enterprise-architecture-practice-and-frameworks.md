---
title: Enterprise Architecture Practice and Frameworks
folder: 07-enterprise-architecture
order: 1
sources_verified: 2026-12-14
---

# Enterprise Architecture Practice and Frameworks

Use a framework for its vocabulary and its artefact list, not as a process to be completed; the deliverables that matter are capability ownership, target state, and a funded roadmap.

> **The principle I use here.** An architecture practice produces decisions, not diagrams. The artefacts that survive are the ones a change process reads. See [Evidence-driven architecture decisions](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/engineering/05-evidence-driven-architecture-decisions.md).

## What the frameworks are for

TOGAF, maintained by The Open Group, is described by its owner as an enterprise architecture methodology and framework, and it is built around an Architecture Development Method. This pass read the framework's overview page, not the method's phase descriptions, so the phases are not enumerated here. ArchiMate, from the same body, is described as an open and independent modelling language for enterprise architecture, supported by multiple tool vendors; its layer structure is not restated here for the same reason.

The practical reading: TOGAF answers "what artefacts does an architecture practice produce and in what order", ArchiMate answers "how do I draw them consistently so another architect can read them". Neither answers "should this system be a modular monolith", which is why this handbook spends most of its pages on the technical decisions.

## Cloud adoption frameworks are the operational layer

Both major clouds publish a framework for moving an organization onto their platform:

- **Microsoft Cloud Adoption Framework** organizes work into strategy, plan, ready, adopt, govern and manage, with landing zones as the reference implementation of the "ready" stage: identity, network, policy, logging and cost management established before workloads arrive.
- **AWS Cloud Adoption Framework** organizes guidance into perspectives covering business, people, governance, platform, security and operations.

For an architect, the useful part is the landing zone: it is where organizational standards become concrete (subscription or account structure, network segmentation, logging destination, policy assignments). If you skip it, every workload team invents its own answer, and governance becomes a review meeting.

## The artefacts that survive

| Artefact | Purpose | Kept current by |
|---|---|---|
| Capability map | What the business does, independent of systems | Business architecture, reviewed yearly |
| Application portfolio | Who owns what, lifecycle, criticality | Portfolio review, quarterly |
| Context map and interface inventory | How systems connect, contract owner, versioning | Per change, per integration |
| Target state and roadmap | Where the architecture is going, sequenced | Roadmap review, quarterly |
| Decision records | Why the architecture is what it is | Per decision, per [../01-well-architected-foundations/04-architecture-reviews-scorecards-and-adrs.md](../01-well-architected-foundations/04-architecture-reviews-scorecards-and-adrs.md) |

This short list is the handbook's judgement about what stays useful, not a framework's own deliverable list. Everything else in a framework is optional. A portfolio with owners and criticality plus a live interface inventory prevents more incidents than a hundred pages of reference architecture.

## Making it work in a real organization

1. **Tie every standard to a failure it prevents.** "All public endpoints go through the gateway" is enforceable because it prevents unlogged exposure, and people accept it for that reason.
2. **Publish a golden path.** A paved road with templates, pipelines and default policy gets used; a document of prohibitions gets routed around.
3. **Keep an exception register.** Standards with no exception process are either ignored or weaponised. Register the exception, name the owner, set an expiry.
4. **Measure the portfolio, not the paperwork.** Count systems with an owner, interfaces with a contract, and decisions with a revisit date. Those three numbers describe architecture health better than any maturity score.

## Where enterprise architecture goes wrong

- Producing current-state diagrams nobody uses because no change process reads them.
- Owning decisions that delivery teams must implement, without owning delivery.
- Treating the framework's phases as gates, which converts architecture into a queue.
- Standardising technology without funding the migration away from the old one.

## Sources

- [TOGAF](https://www.opengroup.org/togaf), The Open Group. Supports: ADM phases and framework scope.
- [ArchiMate overview](https://www.opengroup.org/archimate-forum/archimate-overview), The Open Group. Supports: modelling language and layers.
- [Microsoft Cloud Adoption Framework](https://learn.microsoft.com/en-us/azure/cloud-adoption-framework/), Microsoft Learn. Supports: adoption phases and governance.
- [Landing zone design area](https://learn.microsoft.com/en-us/azure/cloud-adoption-framework/ready/landing-zone/), Microsoft Learn. Supports: what a landing zone contains.
- [AWS Cloud Adoption Framework](https://aws.amazon.com/cloud-adoption-framework/), AWS. Supports: the six perspectives.

## Related

- [02-integration-styles-and-patterns.md](02-integration-styles-and-patterns.md)
- [04-governance-guardrails-and-platform-engineering.md](04-governance-guardrails-and-platform-engineering.md)
- [../01-well-architected-foundations/04-architecture-reviews-scorecards-and-adrs.md](../01-well-architected-foundations/04-architecture-reviews-scorecards-and-adrs.md)

## Related skills

- [`architecture-governance`](../../skills/enterprise-architecture/architecture-governance/SKILL.md)
- [`analyze-repo`](../../skills/tools-integrations/analyze-repo/SKILL.md)
- [`platform-engineering`](../../skills/enterprise-architecture/platform-engineering/SKILL.md)
- [`threat-modeling-compliance`](../../skills/enterprise-architecture/threat-modeling-compliance/SKILL.md)
