---
name: legacy-modernization
description: >-
  Plans and de-risks the modernization of legacy systems and estates: assessing the
  portfolio, choosing per workload among the Cloud Adoption Framework's retire, retain,
  replace or migrate decisions and its rehost, replatform, refactor, rearchitect and
  rebuild strategies, then delivering incrementally with strangler fig, anti-corruption
  layers, branch by abstraction, parallel running and phased data migration. Use when
  the user mentions a legacy system, mainframe, monolith migration, a rewrite, lift and
  shift, cloud migration waves, the 6 or 7 Rs, or strangler fig.
license: MIT
metadata:
  category: enterprise-architecture
  version: "1.0.0"
  tags: "enterprise, legacy-modernization, migration, strangler-fig, anti-corruption-layer, branch-by-abstraction, cloud-adoption-framework, rehost, refactor"
---

# Legacy Modernization

Legacy modernization changes where and how existing systems run while the business keeps
running on them. Most failures come from big-bang rewrites, chasing feature parity and
moving everything the same way. Good looks like this: every workload has a reasoned
decision (including "retire" and "retain"); the degree of change matches the value it
unlocks; delivery is incremental with working software in production early; each step
has a tested rollback; and the organization changes how it works so the new estate does
not become the next legacy.

## When to use

- Assessing a portfolio of applications for cloud migration or modernization.
- Choosing a strategy per workload (rehost, replatform, refactor, rearchitect, rebuild, replace, retire, retain).
- Breaking up a monolith or mainframe incrementally instead of rewriting it.
- Planning data migration, coexistence, cutover and rollback for a legacy replacement.
- Sequencing migration waves and modernization phases.

## When not to use

- Greenfield architecture with no legacy constraint: use `architecture-patterns` and `system-design`.
- Refactoring code inside one codebase: use `code-quality` and `design-patterns`.
- Finding bounded contexts and context maps in depth: use `strategic-ddd`.
- Messaging and integration between coexisting systems: use `enterprise-integration-patterns`.
- Azure target foundations (subscriptions, networking, policy): use `azure-landing-zones`.

## Core principles

1. **Decide whether before how.** Rationalize first: retire, retain, replace or migrate.
   Only workloads that migrate get a migration strategy (CAF).
2. **Match the degree of change to the value.** More change brings more cloud value and
   more cost, time and skills. Avoid over-modernizing; rehosting does not fix existing
   performance or reliability problems.
3. **Outcomes, not feature parity.** State the business outcomes (cost of change, risk,
   retirement date, new capability). Rebuilding "what exists today" is a large, risky
   specification effort that tends towards a big-bang cutover (Cartwright, Horn, Lewis).
4. **Incremental displacement.** Replace behaviour piece by piece behind seams so value
   ships early and each step is small enough to roll back (strangler fig).
5. **Protect the new model.** Translate at the boundary (anti-corruption layer) so the
   new system does not inherit legacy semantics.
6. **Transitional architecture is an investment.** Facades, mimics and sync jobs that
   you will delete later are worth their cost when they cut risk. Plan their removal.
7. **Every cutover has a rollback and a decision owner.** Rollback criteria, authority
   and fallback period are agreed before the change.
8. **Change the organization too.** Without changes to ways of working and leadership,
   the new system gets as tangled as the old one (Fowler).

## Workflow

1. **Clarify drivers and constraints.** Ask:
   - Why now? (datacenter exit date, end of support, cost of change, regulatory, new capability)
   - What outcome would make this a success in 12 months?
   - Hard deadlines, budget, downtime tolerance, regulatory or residency constraints?
   - Who owns each system, and who still understands it?
2. **Inventory and rationalize.** For each workload record business value, owner,
   technical health, dependencies and constraints, then assign retire, retain (with a
   review date), replace (SaaS) or migrate. Use [assets/workload-assessment.md](assets/workload-assessment.md).
3. **Choose a migration strategy per migrating workload** with the decision guide. Set a
   default for the portfolio based on the programme driver; owners justify exceptions.
4. **Assess in depth, scaled to criticality.** Dependencies, compatibility, performance
   and capacity from measured data, availability and recovery objectives, connectivity,
   security and compliance, data and downtime tolerance. Separate changes required for
   migration from optional modernization. See [references/assessment-and-rationalization.md](references/assessment-and-rationalization.md).
5. **For rearchitect or rebuild: find seams.** Map business capabilities and value
   streams, identify bounded contexts (`strategic-ddd`), find interception points (API
   calls, messages, database writes, batch files, UI routes).
6. **Pick displacement patterns** per seam: strangler fig facade, event interception,
   legacy mimic, anti-corruption layer, branch by abstraction, dark launching, canary,
   parallel running. See [references/incremental-displacement-patterns.md](references/incremental-displacement-patterns.md).
7. **Plan data migration and coexistence:** system of record per entity at each phase,
   sync direction (CDC, events, batch), reconciliation, cutover and rollback. See
   [references/data-migration-and-cutover.md](references/data-migration-and-cutover.md).
8. **Sequence.** Dependency groups move together; start with high-value, low-effort,
   representative workloads; stabilize fragile areas in a "phase 0"; modernize
   prerequisites first; keep early waves small.
9. **Produce:** rationalization table, strategy per workload with rationale, target
   sketch per workload, seam map, transitional architecture list with removal dates, wave
   or phase plan, risk register, cutover runbooks (use [assets/cutover-runbook.md](assets/cutover-runbook.md)).

## Decision guide

Rationalization (does the workload move at all?), per the CAF:

| If… | Decide… | Because… |
|-----|---------|----------|
| Low business value or duplicates another system | Retire | Cheapest migration is none; retire before the first wave |
| Regulation or a hard technical constraint keeps it in place, or there is no driver to move | Retain, with a review date | Constraints change over time |
| A SaaS product meets the need with little customization | Replace | Buying beats rebuilding commodity capability |
| Ongoing value and no known blocker | Migrate, then pick a strategy | Proceed to strategy selection and assessment |

Migration strategy (how does it move?), per the CAF:

| If… | Prefer… | What changes |
|-----|---------|--------------|
| Stable and compatible, deadline leaves little time, team new to the cloud | Rehost | Hosting location only |
| Reduce patching and infrastructure work without a rewrite; simpler reliability and DR; moderate repackaging effort is acceptable | Replatform | Hosting platform (for example to PaaS or containers), minimal code |
| Technical debt drives high maintenance cost; cloud services can improve performance or observability | Refactor | Code, same architecture |
| Design limits scale or delivery speed, blocks new features, or components scale differently | Rearchitect | Architecture and code |
| Legacy is obsolete and modernization is not feasible; business needs faster innovation | Rebuild | The whole solution |
| Known performance or reliability problems | Replatform or refactor rather than rehost | Rehosting does not fix existing problems |
| Planned modernization within a year or two | Fund the modernization as part of the migration | Avoid migrating twice |

Delivery approach:

| If… | Prefer… | Because… |
|-----|---------|----------|
| Requests can be intercepted at a boundary and the old system can keep running | Strangler fig with a routing facade | Incremental, reversible, early value |
| You cannot intercept requests or cannot change the legacy system | Event interception, CDC-based sync or a planned cutover | Azure guidance: strangler fig does not fit without interception |
| New code must call legacy with different semantics | Anti-corruption layer | Keeps the new domain model clean |
| Replacing a widely used library or framework inside one codebase | Branch by abstraction | Keeps trunk releasable during the swap |
| High-risk calculation or decision logic | Parallel running with automated comparison, then switch | Proves equivalence on real data before users depend on it |
| Small system that is simple to replace whole | Direct replacement | Transitional architecture would cost more than it saves |
| Complex change to a mission-critical workload | Parallel deployment with progressive traffic shift | CAF: near-zero downtime and immediate fallback, at duplicate cost |

## Patterns and anti-patterns

```text
✅ Facade routes /orders/* to the new service, everything else to legacy.
   Week 1: 5% of traffic, compare error rates; week 2: 50%; week 3: 100%.
   Legacy order code is deleted only after the fallback period ends.
❌ Two-year rewrite with a "feature-complete" go-live weekend.
```

```text
✅ New billing service calls legacy customer data through an anti-corruption layer
   that maps CUST_REC fields to the new Customer model.
❌ New service reads legacy tables directly and copies their column names "for now".
```

```text
✅ Rationalization first: 18% retired, 9% retained with review dates, 12% replaced by
   SaaS, the rest migrated with a rehost default and justified exceptions.
❌ Every workload gets the same strategy because it is "the cloud strategy".
```

## Azure mapping

| Need | Microsoft guidance or service |
|------|-------------------------------|
| Discovery and assessment of servers and databases | Azure Migrate (primary tool named in CAF migration assessment) |
| Code assessment for .NET and Java modernization | GitHub Copilot app modernization (named in CAF assessment tooling) |
| Wave planning and tracking | CAF migration roadmap guidance; a shared plan such as Azure DevOps Boards |
| Strangler facade | Azure API Management or an application gateway as the routing layer |
| Anti-corruption layer | API Management plus Azure Functions for mapping; Service Bus, Event Grid or Event Hubs for an asynchronous variant |
| Database extraction | Change data capture to sync domain data into a new store, validate, then switch the system of record |
| Rollback automation | IaC (Bicep, ARM templates, Terraform) to redeploy known-good states; blue-green or canary |

## Checklist

- [ ] Drivers and measurable outcomes are written down and agreed by business owners.
- [ ] Every workload has a rationalization decision; retained workloads have review dates.
- [ ] Every migrating workload has a strategy with a rationale; exceptions to the default are justified.
- [ ] Assessment used measured performance and dependency data, not a copy of current sizing.
- [ ] Changes required for migration are separated from optional modernization.
- [ ] Dependency groups are known and not split across waves.
- [ ] Each seam has a displacement pattern and each transitional component has an owner and removal date.
- [ ] System of record per entity is defined for every phase, with sync direction and reconciliation.
- [ ] Each cutover has rollback criteria, a named decision owner, a fallback period and a rehearsed procedure.
- [ ] Progressive exposure (percentages of traffic or users) is planned for risky changes.
- [ ] Hypercare staffing is scheduled after each cutover.
- [ ] Legacy components are decommissioned after migration, and their cost removal is tracked.

## Sharp edges

- **The feature-parity trap.** Symptom: the specification of "what it does today" never
  ends. Cause: replacement framed as parity. Fix: start from outcomes; let users drop
  unused behaviour; deliver slices.
- **Rehost and hope.** Symptom: the same outages, now in the cloud, at higher cost.
  Cause: rehosting workloads with known reliability or performance problems. Fix:
  replatform or refactor those, or fix the problem first.
- **Facade as a single point of failure.** Symptom: the strangler facade causes outages.
  Fix: make it highly available, observable and simple; no business logic in it.
- **Shared database coupling.** Symptom: old and new systems write the same tables and
  corrupt each other's invariants. Fix: one writer per entity per phase; sync with CDC or
  events; validate before switching the system of record.
- **Rollback that is not real.** Symptom: once legacy objects are dropped or data has
  diverged, going back means data loss. Fix: keep legacy objects until the fallback
  period ends; treat removal as a deliberate final step per domain; decide up front
  whether rollback is required and what loss is acceptable.
- **Immortal transitional architecture.** Symptom: mimics and sync jobs still running
  years later. Fix: removal dates on every transitional component, tracked like features.
- **Approval mistaken for go-ahead.** CAF: approving the assessment or roadmap authorizes
  planning or preparation only; each cutover still needs readiness validation.

## Related skills

- `strategic-ddd` — bounded contexts and context maps that define seams.
- `enterprise-integration-patterns` — messaging, CDC and translation during coexistence.
- `architecture-governance` — decision records for strategy choices.
- `zero-downtime-deployment` — progressive exposure and safe cutover techniques.
- `azure-landing-zones` — the target platform for migrated workloads.
- `data-platform-architecture` — where migrated data lands for analytics.
- `testing-strategies` — characterization tests around legacy behaviour.
- `software-lifecycle` — retire/retain decisions and data-retention evidence.

## Reference files

| File | Read it when |
|------|--------------|
| [references/assessment-and-rationalization.md](references/assessment-and-rationalization.md) | Running portfolio discovery, rationalization, business case and wave planning |
| [references/incremental-displacement-patterns.md](references/incremental-displacement-patterns.md) | Choosing and applying strangler fig, ACL, branch by abstraction, mimics, parallel running |
| [references/data-migration-and-cutover.md](references/data-migration-and-cutover.md) | Moving data, coexistence, reconciliation, cutover and rollback |
| [assets/workload-assessment.md](assets/workload-assessment.md) | Recording the decision for one workload |
| [assets/cutover-runbook.md](assets/cutover-runbook.md) | Preparing a cutover with rollback |

## Sources

- [Select your cloud migration strategies — Cloud Adoption Framework](https://learn.microsoft.com/en-us/azure/cloud-adoption-framework/plan/select-cloud-migration-strategy) — retire/retain/replace/migrate and the five strategies.
- [Migration assessment — Cloud Adoption Framework](https://learn.microsoft.com/en-ca/azure/cloud-adoption-framework/plan/assess-workloads-for-cloud-migration) — business case, per-workload assessment, tooling, outputs.
- [Migration roadmap (wave planning) — Cloud Adoption Framework](https://learn.microsoft.com/en-us/azure/cloud-adoption-framework/migration/roadmap-waves) — dependency groups, wave sizing, rollback criteria.
- [Plan your cloud modernization — Cloud Adoption Framework](https://learn.microsoft.com/en-us/azure/cloud-adoption-framework/modernize/plan-cloud-modernization) — phases, in-place vs parallel deployment, rollback practices.
- [Strangler Fig pattern — Azure Architecture Center](https://learn.microsoft.com/en-us/azure/architecture/patterns/strangler-fig) — facade phases, database extraction, when not to use.
- [Anti-corruption Layer pattern — Azure Architecture Center](https://learn.microsoft.com/en-us/azure/architecture/patterns/anti-corruption-layer) — translation boundary, considerations, Azure example.
- [Strangler Fig — Martin Fowler](https://martinfowler.com/bliki/StranglerFigApplication.html) — rationale, transitional architecture, four activities.
- [Patterns of Legacy Displacement — Cartwright, Horn, Lewis, martinfowler.com](https://martinfowler.com/articles/patterns-legacy-displacement/) — pattern catalogue, feature parity warning.
- [Legacy Mimic — martinfowler.com](https://martinfowler.com/articles/patterns-legacy-displacement/legacy-mimic.html) — service-providing and service-consuming mimics.
- [Branch By Abstraction — Martin Fowler](https://martinfowler.com/bliki/BranchByAbstraction.html) — steps for swapping a dependency while releasing.
