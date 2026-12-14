# Assessment, rationalization and wave planning

Deep reference for the `legacy-modernization` skill. Follows the Cloud Adoption
Framework's migration planning guidance (strategy selection, migration assessment and
migration roadmap pages).

## 1. Build the inventory

For each workload capture at least:

| Field | Why |
|-------|-----|
| Business owner and technical owner | Decisions need accountable people |
| Business value and criticality | Drives rationalization and assessment depth |
| Users and usage (measured) | Avoid sizing from guesses |
| Components and dependencies (incoming and outgoing) | Defines dependency groups and sequencing |
| Technology stack and support status | Compatibility and end-of-support deadlines |
| Data stores, volumes, change rates | Data path and downtime planning |
| Availability and recovery objectives | Target design and cutover approach |
| Security, compliance and residency constraints | Target platform and controls |
| Known problems (performance, reliability, debt) | Rehost will not fix them |
| Planned changes in the next one to two years | Fund modernization with migration |

## 2. Rationalize

CAF's rationalization decides whether each workload moves at all.

| Disposition | Choose when |
|-------------|-------------|
| Retire | Low business value, or duplicates another system |
| Retain | Regulation or a hard technical constraint keeps it in place, or there is no driver to move. Give it a review date |
| Replace | A SaaS product meets the business need with little customization |
| Migrate | Ongoing value and no known blocker in the target cloud |

A useful success measure from the CAF page: all obsolete workloads retired before the
first wave.

## 3. Choose a strategy for migrating workloads

The CAF lists five strategies on a spectrum of change:

| Strategy | What changes | Typical triggers |
|----------|--------------|------------------|
| Rehost | Hosting location only | Stable and compatible workload; tight deadline; team new to the cloud |
| Replatform | Hosting platform, minimal code | Cut patching and infrastructure toil; simpler reliability and DR; moderate repackaging effort acceptable |
| Refactor | Internal code structure, same architecture | Technical debt drives maintenance cost; cloud services can improve performance or observability |
| Rearchitect | Architecture and code | Design limits scale or delivery speed; blocks features; components scale differently |
| Rebuild | Whole solution, cloud-native | Legacy obsolete and modernization not feasible; need for faster innovation |

Rules from the guidance:

- The strategy is a working choice that sets the intended degree of change; it does not
  finalize the target services.
- Large portfolios use a default strategy set by the programme driver (for example a
  datacenter exit favours rehost); owners justify exceptions.
- Rehosting does not fix existing performance or reliability problems.
- If modernization is planned within a year or two, fund it as part of the migration.

The CAF modernization planning page treats replatform, refactor and rearchitect as a
continuum that is often combined, and warns against over-modernizing.

## 4. Assess in depth

Scale depth to criticality and complexity. Areas from the CAF migration assessment:

- Components and dependencies that affect feasibility or sequencing.
- Infrastructure and software compatibility.
- Performance and capacity (peak demand, growth), measured rather than copied from
  current sizing.
- Availability and recovery objectives.
- Connectivity and integrations that must keep working.
- Security and compliance: identity, security policies, data residency.
- Migration constraints: acceptable downtime, execution restrictions.

For each workload, separate the changes required to migrate from optional modernization,
and record each blocker with its remediation.

Tooling named by the CAF includes Azure Migrate (servers, databases, VMs in other
clouds, initial cost comparison), Dr Migrate, GitHub Copilot app modernization for .NET
and Java code, CAST Highlight or CloudPilot for other languages, and Cloudockit. Check
automated findings against application knowledge, and have finance validate cost
assumptions.

## 5. Business case

Compare over three to five years:

- Current environment operating costs and planned investments (for example hardware refresh).
- Target environment costs, workload and shared platform.
- Migration investment: labour and tooling.
- Transition costs: running both environments during migration.
- Business benefits: deadlines met, risk reduced, capabilities enabled.

Cost savings are not always the justification; regulatory or business needs can require
migration even when operating cost rises. Outputs per workload: keep, change or defer the
strategy; proposed target; approve, revise or do not proceed. Approval authorizes
planning only; material changes to assumptions trigger a new review.

## 6. Wave planning

From the CAF migration roadmap:

- Start from the dependency map. Group components that must move together; those groups
  are the building blocks of waves. A wave never splits a group.
- Fixed business deadlines go first. Otherwise start with high-value, low-effort,
  representative workloads; complex critical workloads follow successful earlier waves.
  Reconsider low-value, high-effort workloads.
- Keep early waves small; grow them as the process becomes predictable.
- Each wave defines a data path and downtime approach per dependency group:
  - Migration with downtime: simpler, no continuous sync.
  - Near-zero downtime: continuous replication, more tooling and testing.
  - Data paths: private connectivity (for example ExpressRoute, with long lead time),
    VPN, encrypted internet transfer, or offline transfer devices for large volumes with
    an online sync afterwards.
- Rollback: define criteria, decision authority per cutover, feasibility (some
  migrations cannot return without data loss) and the fallback period during which the
  source stays available.
- Roadmap approval authorizes preparation only; each cutover needs readiness validation.

## 7. Modernization phases (for rearchitect and rebuild)

From the CAF modernization planning page:

- Divide work into phases by component or layer, priority and complexity, or business
  function.
- Start with low-risk, high-value changes (an internal service before the public site);
  aim to finish phase 1 in a month or two.
- Use a "phase 0" to stabilize fragile areas. Modernize prerequisites first.
- Define success criteria per phase (technical goals, quality gates, time and budget).
- Choose in-place deployment for small reversible changes with acceptable maintenance
  windows; parallel deployment for complex or mission-critical changes that need
  minimal downtime and immediate fallback, at the cost of duplicate infrastructure and
  data sync.
- Adapt the plan after each phase.
