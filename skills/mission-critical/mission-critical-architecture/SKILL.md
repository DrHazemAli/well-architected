---
name: mission-critical-architecture
description: >-
  Guides the design of mission-critical workloads using Microsoft's mission-critical design
  methodology: reliability targets and composite SLO math, critical flows, active-active
  multi-region design, deployment stamps and scale units, global versus regional resources, and
  failure domains. Use when the user says mission-critical, five nines, 99.99%, active-active,
  multi-region, deployment stamps, scale units or blast radius, or asks whether a workload needs
  that level of reliability.
license: MIT
metadata:
  category: mission-critical
  version: "1.0.0"
  tags: "mission-critical, reliability, active-active, multi-region, deployment stamps, scale units, composite slo, azure well-architected"
---

# Mission-Critical Architecture

A mission-critical workload is one whose unavailability or underperformance carries significant
financial cost (business-critical) or human cost (safety-critical). Designing one is mostly about
three things: knowing exactly which user flows must stay up and to what target, isolating failure
so that one broken part never takes the whole system down, and automating everything so humans
are not on the critical path. Good looks like independent, replaceable regional stamps behind a
small set of highly available global resources, a target that the business agreed to and the
math supports, and a team that can prove it under load and failure.

This is the entry-point skill for the mission-critical category. It sets the target and the
shape of the system, then routes to the six specialist skills.

## When to use

- Deciding whether a workload needs a mission-critical design at all, and at what tier.
- Setting an availability target and checking it with composite SLO math.
- Designing an active-active multi-region architecture with deployment stamps.
- Separating global, regional and stamp resources, and sizing stamps for failover load.
- Reviewing an existing "highly available" design for hidden single points of failure.

## When not to use

- Defining SLIs, SLOs, error budgets and postmortems in general: use `reliability-engineering`.
- A single-region, zone-redundant app is enough (most workloads): use `azure-well-architected`
  and `azure-app-hosting`.
- Generic architecture style choices (microservices vs modular monolith): use
  `architecture-patterns` or `system-design`.
- Subscription and management group layout for the whole organisation: use `azure-landing-zones`.

## Core principles

1. **Design for the business target, not for maximum availability.** Mission-critical does not
   mean the same for everyone. Start from tolerable downtime, RTO and RPO per critical flow, and
   revisit them once cost and complexity become clear.
2. **Avoid complexity you do not need.** A single-region, multi-zone design may suffice for many
   critical workloads. Do not default to active-active multi-region without strong requirements.
3. **Active-active when you need regional fault tolerance.** Distribute across availability zones
   and regions, with every region serving live traffic, so failover is the normal path, not a
   rehearsed exception.
4. **Isolate failure with independent stamps.** A stamp is a replaceable, as-stateless-as-possible
   unit of capacity that never calls another stamp. Failure, deployment and scale all happen per
   stamp.
5. **Global resources are few, highly available and free of regional dependencies.** A global
   resource that depends on one region turns a regional outage into a global one.
6. **Automate end to end.** Human error is a leading cause of downtime. Deployment, scaling,
   failover and routine operations run from code and pipelines.
7. **Detect fast with a health model.** Define healthy and unhealthy per flow and component, and
   let that model drive routing, alerts and automated action.
8. **Prove it continuously.** Load and chaos tests run in the pipeline; recovery is rehearsed.

## Workflow

### 1. Qualify the workload (ask before designing)

Ask the user, and do not proceed on guesses:

- What does the workload do, and what happens when it is down for 1 minute, 1 hour, 1 day?
  (Revenue, safety, regulatory, reputational impact.)
- Which user and system flows exist? Which are critical? Who owns each?
- Current architecture, regions, data stores, traffic profile (peak RPS, seasonality, growth).
- Required RTO and RPO per flow; data residency constraints; client types (browser, mobile,
  devices, partner APIs).
- Budget and team capacity: can the team run multiple regions and ephemeral stamps?

Then classify the workload with the tier table in
[references/reliability-targets.md](references/reliability-targets.md) and the worksheet in
[assets/workload-qualification.md](assets/workload-qualification.md). If the answers point to
tier 2 or 3, say so and recommend a simpler design; that is a valid outcome of this skill.

### 2. Set the target and check it with composite SLO math

- Write a target per critical flow, not one number for the whole app.
- List every dependency on the flow's path, including identity, DNS, secrets, the global entry
  point and your own code and operations.
- Compute the composite: serial dependencies multiply; redundant, independent stamps combine as
  `1 - Π(1 - Aᵢ)`. Show the calculation. Use `scripts/composite_slo.py` or the worked example in
  [references/reliability-targets.md](references/reliability-targets.md).
- Flag targets the design cannot reach (for example, a single global entry point caps the
  composite no matter how many regions you add).

### 3. Shape the architecture

- Classify every resource as global, regional or stamp using the matrix in
  [assets/resource-layer-matrix.md](assets/resource-layer-matrix.md) (lifetime, state, reach,
  dependencies, scale limits, DR impact).
- Choose regions: at least two; for 99.99% or higher, Microsoft recommends a minimum of three.
  Prefer regions with availability zones and close to users.
- Define the scale unit (stamp): what it contains, its tested throughput, and the headroom it
  needs to absorb another stamp's traffic.
- Decide stamp-to-subscription mapping and where global resources live (dedicated subscription).
- Draw it (Mermaid is fine) and record decisions as ADRs (see `architecture-governance`).

### 4. Route to the specialist skills

| Concern | Skill |
|---------|-------|
| Health model, health endpoints, health-driven alerts | `health-modeling` |
| Global entry point, probes, failover, WAF, DDoS | `global-traffic-routing` |
| Data store choice, replication, conflicts, RPO/RTO, backup | `multi-region-data` |
| Ephemeral blue/green stamps, canary, schema changes | `zero-downtime-deployment` |
| Failure mode analysis, chaos, load testing, game days | `resilience-testing` |
| Runbooks, incidents, DR drills, rotation, quotas | `mission-critical-operations` |

### 5. Produce

- `docs/reliability/targets.md`: flows, owners, targets, RTO/RPO, composite SLO calculation.
- `docs/architecture/overview.md`: layers, stamps, regions, diagram, open risks.
- ADRs for region count, compute platform, global routing, data platform, stamp sizing.
- A cost note: what the reliability level costs (duplicate stamps, per-region data writes,
  engineering time) and what simpler option was rejected and why.

## Decision guide

| If… | Prefer… | Because… |
|-----|---------|----------|
| Target ≤ 99.9% and RTO in hours | Single region, zone-redundant, backups | Multi-region cost and complexity are not justified |
| Target around 99.95%, RTO in minutes | Zone-redundant primary plus warm standby or active-active | Matches the business-critical tier in Microsoft's DR guidance |
| Target ≥ 99.99%, RTO in seconds, RPO near zero | Active-active across ≥ 3 regions with stamps | Two regions leave no headroom while one is down; Microsoft recommends three |
| Only one region is allowed (sovereignty) | Several stamps across zones in that region | Mitigates some risk, but caps the attainable composite SLO |
| Chatty components, latency-sensitive | One stamp per zone, several stamps per region | Keeps calls in-zone while keeping zone redundancy at stamp level |
| Workload hits per-resource or subscription limits | More stamps (and subscriptions as scale units) | Scale out by units rather than up |
| Need state shared across regions | Global data store with replication | Stamps must stay stateless and replaceable |
| A component's failure must not stop the flow | Asynchronous messaging, queue-based load leveling | Accept now, process when the dependency recovers |
| Team cannot yet operate multi-region | Invest in automation and health modeling first | Multi-region without automation adds failure modes |

## Patterns and anti-patterns

```text
✅ Stamp calls only its own regional resources and global resources; state syncs through the
   global data platform.
❌ Stamp in region A calls an API in region B when its local API fails ("dog-legging"). It couples
   failure domains; remove the whole stamp from rotation instead.

✅ Each stamp has its own Key Vault; global resources use a separate vault.
❌ One vault in the primary region holds the certificate the global entry point needs. A regional
   outage there becomes a global outage.

✅ Stamp capacity = own peak + share of a failed stamp's peak, proven by load test.
❌ Two regions each running at 70% at peak: when one fails, the other needs 140%.

✅ Composite SLO calculated per flow, including identity, DNS and your own deployments.
❌ Quoting the best Azure service SLA as the workload's availability.
```

## Checklist

- [ ] The business agreed per-flow targets, RTO and RPO, and the cost of reaching them.
- [ ] Composite SLO is calculated per critical flow, with every dependency listed.
- [ ] A simpler tier was considered and rejected with a written reason.
- [ ] Every resource is classified as global, regional or stamp; no global resource depends on a
      single regional resource.
- [ ] Stamps hold no long-lived state and do not call other stamps.
- [ ] Stamp throughput is a tested number and includes failover headroom.
- [ ] At least two regions (three for ≥ 99.99%), zones used where available.
- [ ] Each stamp (and global resources) has a dedicated subscription or a documented reason not to.
- [ ] Health model, deployment, data, routing, testing and operations each have an owner and a
      design (see the routing table).

## Sharp edges

- **The global entry point caps your SLO** — adding regions stops improving the composite. A
  single global routing service is a service-level single point of failure; its availability
  multiplies into every flow. Accept it explicitly, or design redundant routing (see
  `global-traffic-routing`) only if the target truly needs it.
- **Parallel math assumes independence and instant failover** — real stamps share code, config,
  pipelines and dependencies, and failover takes detection time. Subtract the failover window and
  treat a bad deployment as a correlated failure; that is why stamps deploy one at a time.
- **Failover demand meets regional capacity limits** — in a regional outage many customers fail
  over to the same regions. Quota is not capacity; plan headroom and consider capacity
  reservations (see `mission-critical-operations`).
- **"Active-active" with a single write region** — the app looks active-active but writes stop
  when that region fails. Make the data design explicit (see `multi-region-data`).
- **Multicloud as the default answer** — Microsoft's guidance strongly advises against it as a
  default because the operational complexity likely adds more risk than it removes.
- **Archived reference code** — the Azure/Mission-Critical GitHub repositories were archived in
  January 2025. Use them as examples; take current guidance from Microsoft Learn.

## Related skills

- `reliability-engineering` — SLIs, SLOs, error budgets, postmortems (do not duplicate here).
- `azure-well-architected` — the five pillars and workload reviews for non-mission-critical tiers.
- `azure-landing-zones` — subscription and network topology the stamps live in.
- `azure-iac-bicep` — stamp templates that can be deployed and destroyed repeatedly.
- `architecture-governance` — ADRs for the decisions this skill produces.
- The six specialist skills listed in the routing table.

## Reference files

| File | Read it when |
|------|--------------|
| [references/design-methodology.md](references/design-methodology.md) | You need the methodology, the design principles by pillar, or the design-area map |
| [references/reliability-targets.md](references/reliability-targets.md) | You set targets, compute a composite SLO or pick a tier |
| [references/stamps-and-layers.md](references/stamps-and-layers.md) | You design global/regional/stamp layers, scale units, subscriptions or region count |
| [assets/workload-qualification.md](assets/workload-qualification.md) | You need to decide whether the workload needs this level at all |
| [assets/resource-layer-matrix.md](assets/resource-layer-matrix.md) | You classify resources into layers |
| [scripts/composite_slo.py](scripts/composite_slo.py) | You want to compute serial and redundant composite availability |

## Sources

- [Mission-critical workloads (overview)](https://learn.microsoft.com/azure/well-architected/mission-critical/mission-critical-overview) — definition, challenges, design areas.
- [Design methodology for mission-critical workloads](https://learn.microsoft.com/azure/well-architected/mission-critical/mission-critical-design-methodology) — five methodology steps; avoid defaulting to active-active.
- [Design principles for mission-critical workloads](https://learn.microsoft.com/en-us/azure/well-architected/mission-critical/mission-critical-design-principles) — principles by pillar, cost trade-offs.
- [Architecture pattern for mission-critical workloads](https://learn.microsoft.com/en-us/azure/well-architected/mission-critical/mission-critical-architecture-pattern) — global, regional stamp and regional layers.
- [Application design of mission-critical workloads](https://learn.microsoft.com/en-us/azure/well-architected/mission-critical/mission-critical-application-design) — scale units, global distribution, loose coupling.
- [Application platform considerations](https://learn.microsoft.com/en-us/azure/well-architected/mission-critical/mission-critical-application-platform) — region count, zones, stamps, containers.
- [Recommendations for defining reliability targets](https://learn.microsoft.com/en-us/azure/well-architected/reliability/metrics) — composite SLO, downtime table, SLA scope.
- [Develop a disaster recovery plan for multi-region deployments](https://learn.microsoft.com/en-us/azure/well-architected/design-guides/disaster-recovery) — criticality tiers with RTO/RPO.
- [Networking and connectivity for mission-critical workloads](https://learn.microsoft.com/en-us/azure/well-architected/mission-critical/mission-critical-networking-connectivity) — global routing as a single point of failure, multicloud advice, dog-legging.
- [Deployment Stamps pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/deployment-stamp) — stamps, scale units, cells.
- [Mission-critical baseline architecture on Azure](https://learn.microsoft.com/azure/architecture/reference-architectures/containers/aks-mission-critical/mission-critical-intro) — the current home of the guidance the archived Azure/Mission-Critical reference implementations followed.
