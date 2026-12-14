---
title: Architecture Reviews, Scorecards and Decision Records
folder: 01-well-architected-foundations
order: 4
sources_verified: 2026-12-14
---

# Architecture Reviews, Scorecards and Decision Records

A review without a written decision is a meeting. Run the review against published questions, score the risks you found, and record what was decided, by whom, and what would reopen it.

> **The principle I use here.** A review that produces no decision record produced nothing. Write what was decided, by whom, and what would reopen it. See [Evidence-driven architecture decisions](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/engineering/05-evidence-driven-architecture-decisions.md). This is the review discipline behind [AI didn't break your production, your architecture did](https://techcommunity.microsoft.com/blog/educatordeveloperblog/ai-didn%E2%80%99t-break-your-production-%E2%80%94-your-architecture-did/4482848).

## The review, in the framework's own terms

Microsoft positions its framework as tenets and decision points, with review tools layered on top. AWS is explicit that a Well-Architected review is "a constructive conversation about architectural decisions" and not an audit. That framing matters for two reasons: it lowers the defensive reaction that kills honest answers, and it makes the output a set of decisions rather than a compliance verdict.

A workable review has five steps:

1. **Scope.** One workload, one boundary. "The platform" cannot be reviewed.
2. **Evidence pack.** Requirements with numbers, the current diagram, the data ownership map, the failure and recovery flows, the cost model.
3. **Question pass.** Walk the pillar pages of whichever framework you report against. Record answers as facts or as unknowns, not as opinions.
4. **Risk list.** Every unknown becomes a risk with an owner and a date. Unknowns are the useful output; a review that found none was not a review.
5. **Decision record.** What was decided, what was rejected, what triggers a revisit.

## The six questions I ask at every boundary

Before the scorecard, walk the boundary in order. These are the questions from my principles collection, and they work on a diagram, an API, a queue or an agent:

1. **Object.** What exactly exists at this boundary: bytes, code points, token IDs, vectors, context, a tool proposal, or committed state?
2. **Contract.** Which parser, schema, tokenizer, model revision, policy or protocol gives that object meaning?
3. **Authority.** What can the object influence now, and did its authority increase at this boundary?
4. **Scope.** Which user, tenant, task, environment and time window constrain it?
5. **Evidence.** What record proves the transformation and the decision without retaining unnecessary sensitive content?
6. **Recovery.** If the decision is wrong, how is execution stopped, contained, reversed and learned from?

A design that cannot answer one of these has an unspecified boundary. It is not automatically unsafe, but its behaviour cannot yet be defended. The full method is in [Hazem's Principles](https://github.com/DrHazemAli/enterprise-system-design/blob/main/principles/README.md).

## A scorecard that fits on a page

| Area | Question | Evidence | Verdict (met / gap / unknown) | Risk owner |
|---|---|---|---|---|
| Requirements | Is every critical quality attribute numeric? | Scenario list | | |
| Boundaries | Is data owned by exactly one component? | Ownership map | | |
| Failure | What happens when each dependency times out? | Failure flow | | |
| Recovery | Are RTO and RPO stated and tested? | Restore drill log | | |
| Security | Is there a threat model and an authz decision per endpoint? | Threat model | | |
| Change | Can one change be released without coordinating every team? | Pipeline map | | |
| Cost | Is there a unit cost and a budget alarm? | Cost model | | |
| Observability | Can you answer "is it broken and where" in minutes? | Dashboard and SLO list | | |

Score gaps as gaps, not as percentages. A percentage invites negotiation about the number; a gap invites an owner.

## Decision records

The Architecture Decision Record practice, introduced by Michael Nygard, captures one decision per file with context, decision, status and consequences. The ADR organization maintains templates and tooling. Azure's Well-Architected guidance recommends maintaining decision records as part of the architect role, which makes them a first-class deliverable rather than documentation debt.

Minimum viable record:

```markdown
# ADR-014: Keep order and payment in one deployable until tenant isolation is required

Status: accepted 2026-12-14
Context: two teams, 11k orders/day, no per-tenant scaling requirement yet
Decision: modular monolith with module-level data ownership
Alternatives rejected: four services (operational cost with no scaling gain)
Consequences: single deploy window; must enforce module boundaries in CI
Revisit when: a tenant needs dedicated scaling or isolation for compliance
```

The "revisit when" line is what makes a record useful two years later. Without it, a decision becomes folklore.

## Diagrams that carry their weight

Use the [C4 model](https://c4model.com/) levels deliberately: context for scope, container for deployables and data stores, component only for the part under review. Most reviews need context and container, and nothing else. For the description itself, ISO/IEC/IEEE 42010:2022 is the standard vocabulary for stakeholders, concerns, viewpoints and views, and is worth citing when a document has to survive an audit.

## Review anti-patterns

- Reviewing a diagram instead of a system: no numbers, no failure paths.
- Inviting only the authors. A review needs one person who will ask "what happens when this dependency is down" without owning the answer.
- Producing findings with no owner. Unowned findings are wishes.
- Reviewing once. A workload review has a cadence tied to material change: new region, new tenant tier, new data class, major dependency.

## Sources

- [Azure Well-Architected Framework](https://learn.microsoft.com/en-us/azure/well-architected/), Microsoft. Supports: tenets, decision points, review tools.
- [Architecture decision record guidance](https://learn.microsoft.com/en-us/azure/well-architected/architect-role/architecture-decision-record), Microsoft. Supports: ADRs as an architect deliverable.
- [AWS Well-Architected Framework](https://docs.aws.amazon.com/wellarchitected/latest/framework/welcome.html), AWS. Supports: review purpose and framing.
- [AWS Well-Architected Tool](https://aws.amazon.com/well-architected-tool/), AWS. Supports: tooling for repeatable reviews.
- [Documenting architecture decisions](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions), Michael Nygard. Supports: ADR format.
- [ADR site and templates](https://adr.github.io/). Supports: templates and tooling.
- [C4 model](https://c4model.com/). Supports: diagram levels.
- ISO/IEC/IEEE 42010:2022, Systems and software engineering, Architecture description. Standard, paywalled; cited by number. Further reading: paywalled, cited by number only.

## Related

- [01-the-well-architected-pillars.md](01-the-well-architected-pillars.md)
- [../07-enterprise-architecture/04-governance-guardrails-and-platform-engineering.md](../07-enterprise-architecture/04-governance-guardrails-and-platform-engineering.md)
- [../13-reliability-and-observability/04-incident-response-and-learning.md](../13-reliability-and-observability/04-incident-response-and-learning.md)

## Related skills

- [`architecture-governance`](../../skills/enterprise-architecture/architecture-governance/SKILL.md)
- [`analyze-repo`](../../skills/tools-integrations/analyze-repo/SKILL.md)
- [`documentation`](../../skills/software-engineering/documentation/SKILL.md)
- [`threat-modeling-compliance`](../../skills/enterprise-architecture/threat-modeling-compliance/SKILL.md)
