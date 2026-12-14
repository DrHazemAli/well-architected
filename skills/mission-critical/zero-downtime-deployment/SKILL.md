---
name: zero-downtime-deployment
description: >-
  Designs release processes that ship changes to mission-critical workloads without user-visible
  downtime: immutable infrastructure, ephemeral blue/green at the deployment-stamp level, canary
  and progressive exposure with bake times, health-gated pipelines, ephemeral environments,
  feature flags, expand/contract schema changes and fast rollback, with Azure Front Door and Azure
  App Configuration examples. Use when the user asks how to deploy without downtime, plan a
  blue/green or canary rollout, change a database schema safely, or design pipeline gates and
  rollback.
license: MIT
metadata:
  category: mission-critical
  version: "1.0.0"
  tags: "mission-critical, zero downtime, blue-green, canary, progressive exposure, feature flags, expand contract, rollback, ci/cd"
---

# Zero-Downtime Deployment

Microsoft's mission-critical guidance treats zero-downtime deployment as a fundamental goal: it
should be possible to roll out updates at any time without affecting users. The way to get there
is to deploy new infrastructure next to the existing infrastructure, test it, move user traffic to
it gradually, and only then decommission the old one. Changes are the most common cause of
incidents, so the release process is a reliability control, not a delivery convenience. Good looks
like this: every release goes out through the same automated pipeline, one stamp or ring at a
time, each step gated by the health model, with a rehearsed way back that takes minutes.

## When to use

- Designing the release process for a workload with a high availability target.
- Planning blue/green, canary or ring-based rollouts.
- Making a database or contract change that old and new code must both survive.
- Deciding pipeline gates, bake times and rollback triggers.
- Introducing feature flags for release control or as kill switches.

## When not to use

- General CI/CD pipeline construction (build, artifact, branching basics): use `devops-cicd`
  and `git-workflows`.
- Writing the IaC templates themselves: use `azure-iac-bicep`.
- Configuring Front Door origins and probes in depth: use `global-traffic-routing`.
- Incident response after a bad release reached users: use `mission-critical-operations` and
  `reliability-engineering`.

## Core principles

1. **There are no low-risk production deployments.** Every change goes through the same safe
   deployment process; frequent small deployments beat infrequent large ones.
2. **Immutable and ephemeral.** Infrastructure and application ship together as a new stamp tied
   to one release. Do not patch running stamps; replace them.
3. **Progressive exposure.** Expose a change to a small group first, then to successively larger
   groups, with bake time between groups long enough to see the health signals.
4. **Health gates decide, people do not.** Each phase starts only when the health model says the
   previous one is healthy. An alert halts the rollout immediately.
5. **Backward and forward compatible.** Old and new versions run side by side, so data and
   contracts must work with both (expand, migrate, contract).
6. **Decouple deploy from release.** Feature flags turn functionality on or off without a
   redeploy and serve as kill switches.
7. **Rollback is a feature.** Know before the release how you will roll back, roll forward or
   redeploy the last known working configuration, and practise it.
8. **No manual production changes.** Everything, including emergency fixes, goes through the
   pipeline; emergency protocols shorten steps but do not skip them.

## Workflow

### 1. Establish what you are deploying into

Ask:

- Is the workload built from deployment stamps (see `mission-critical-architecture`)? How many
  stamps per region, how many regions?
- Which resources are global, regional and per-stamp? Only stamp resources are replaced per
  release; global and regional resources change through their own, slower pipeline.
- What is the global router (Front Door, Traffic Manager, other) and can the pipeline change
  origin weights?
- Is the health model (see `health-modeling`) available as a machine-readable signal?
- Which data stores are shared between old and new stamps?

Produce: a one-page deployment topology showing what is created, shifted and destroyed per release.

### 2. Choose the deployment strategy per layer

Use the decision guide below. For stamp-based workloads, default to ephemeral blue/green stamps.
Write the choice and its rollback path as an ADR (see `architecture-governance`).

### 3. Design the environments

- **Development:** short-lived, created from a feature branch by automation, in a dedicated
  subscription.
- **Test/staging:** short-lived, destroyed after validation; at least one staging environment
  fully reflects production; use synthetic load where production load is absent.
- **Production:** dedicated subscription as the governance boundary.
- Share nothing across environments except deliberate exceptions such as a firewall or a
  synthetic test data source. Everything is IaC.

### 4. Build the pipeline stages and gates

Typical stages: build and unit test, deploy ephemeral environment, smoke tests, integration and UI
tests, load and chaos tests (together), approval where policy requires, production rollout stamp
by stamp. Run smoke tests on every deployment. See
[references/pipeline-gates-and-rollback.md](references/pipeline-gates-and-rollback.md) and
[assets/release-plan-template.md](assets/release-plan-template.md).

### 5. Plan the traffic shift

For each new (green) stamp: deploy, test end to end, add it to the global router at a low weight
(Microsoft's example is 10 percent), verify health, then increase gradually with a short ramp-up
at each step. When all traffic has moved, remove the blue stamp from the router, drain its queues,
detach associations, then decommission it. Details and commands in
[references/stamp-blue-green.md](references/stamp-blue-green.md).

### 6. Make data and contract changes compatible

Apply expand, migrate, contract across at least two releases. Never ship a release that requires
the old code to be gone. See [references/schema-and-data-changes.md](references/schema-and-data-changes.md)
and [assets/schema-change-plan.md](assets/schema-change-plan.md).

### 7. Define rollback triggers and practise them

Name the health states and metrics that halt the rollout, who can approve acceleration in an
emergency, and the exact rollback action at each phase. Rehearse it in staging (see
`resilience-testing`).

## Decision guide

| Situation | Strategy | Rollback | Notes |
|-----------|----------|----------|-------|
| Stamp-based workload, infra and app change together | Ephemeral blue/green stamps, traffic shifted by global router weights | Shift weight back to blue; blue still exists until decommission | Mission-critical default; doubles stamp capacity during release |
| Several stamps or regions | Blue/green one stamp (or region) at a time, bake time between | Stop the wave; shift the affected stamp back | Bake time grows per wave |
| Code-only change inside a stamp, low risk of infra drift | Canary through feature flag targeting or weighted routing | Turn the flag off | Still needs the full pipeline |
| App Service without stamps | Deployment slots with swap | Swap back | Microsoft lists slots as a blue-green option |
| Risky user-facing feature | Feature flag with percentage or targeting rollout | Kill switch | Decouples release from deploy |
| Breaking schema or API change | Expand/migrate/contract over several releases | Old schema still present until contract | Never combine expand and contract in one release |
| Stateful change that cannot be undone (data rewrite) | Roll forward with a tested fix; keep a restore point | Point-in-time restore as last resort | Restore loses writes after the restore point |
| Emergency fix (security, outage) | Same pipeline with accelerated approval, tests and bake time | As above | Define who may accelerate in advance |

## Patterns and anti-patterns

| Do | Avoid |
|----|-------|
| New stamp per release; destroy the old one | Reusing a stamp across releases ("snowflake" drift) |
| Start at a low weight and ramp with health checks | Flipping 100 percent of traffic at once |
| Halt on the first health alert | Pushing on because "it is probably unrelated" |
| Assume a change near an incident caused it and roll back | Investigating for an hour before mitigating |
| Additive schema changes; contract only after all readers moved | Renaming a column in the same release that uses it |
| Flags with an owner and removal date | Permanent flags nobody understands |
| Usage metrics in the health gate | Treating "no errors" as healthy when no users reached the new stamp |
| Disable before delete when decommissioning | Deleting the blue stamp before the watch window ends |

## Checklist

- [ ] All infrastructure and application changes are IaC and pipeline-deployed; no portal changes.
- [ ] Stamps are created per release and destroyed after traffic moves.
- [ ] `main` changes only through pull requests; production deploys from `release/*`; hotfixes
      from `fix/*` merged back to `main`.
- [ ] Smoke tests run on every deployment; load and chaos tests run together before production.
- [ ] The global router can shift weights by pipeline; initial weight is low and the ramp is
      automated.
- [ ] Each phase is gated by the health model, including usage metrics.
- [ ] Bake time is defined per wave and increases with each wave.
- [ ] Rollback, roll-forward and redeploy-last-known-good are documented and rehearsed.
- [ ] Schema changes follow expand/migrate/contract; no release depends on old code being gone.
- [ ] Feature flags are external to the app, have owners and removal dates, and serve as kill
      switches for risky features.
- [ ] Emergency deployment protocol names who can accelerate which gates.
- [ ] Decommissioning drains queues, detaches associations, disables before deleting.
- [ ] Capacity exists for blue and green side by side (quota, IP space, regional capacity).

## Sharp edges

- **Shared data breaks blue/green isolation.** Stamps are replaceable, but the database they share
  is not. A green stamp that writes a new format can break blue. Expand first, in its own release.
- **Weights at low traffic are imprecise.** Front Door weighting skews at low request rates, so a
  "10 percent" canary may see much more or much less. Judge by request counts, not the weight.
- **Session state pins users.** Affinity or in-memory sessions mean shifted users lose state or
  never shift. Keep stamps stateless and avoid session affinity.
- **Bake time in minutes hides slow failures.** Memory leaks, daily jobs and time-zone peaks show
  up over hours or days. Microsoft recommends hours and days, increasing per wave.
- **Doubled capacity during release.** Blue and green coexist; check quota and regional capacity
  before the release, not during it (see `mission-critical-operations`).
- **Rollback of stateful changes.** Rolling back code is easy; rolling back data is not.
  Point-in-time restore loses everything written after the restore point.
- **Flags become debt.** Every flag doubles a code path. Remove flags after full rollout.
- **Hotfixes that skip gates.** Emergency protocols shorten steps; they still run as quickly as
  possible, out of band.
- **Decommission too early.** Keep blue until the watch window ends; disable before deleting.

## Related skills

- `mission-critical-architecture` — stamps and layers this process replaces.
- `health-modeling` — the signals that gate every phase.
- `global-traffic-routing` — origin weights, priorities and probes used for the shift.
- `resilience-testing` — load and chaos tests in the pipeline; rollback rehearsal.
- `multi-region-data` — data stores shared across stamps.
- `devops-cicd`, `git-workflows`, `azure-iac-bicep` — pipeline, branching and templates.
- `reliability-engineering` — error budgets that decide release pace.

## Reference files

| File | Read it when |
|------|--------------|
| [references/stamp-blue-green.md](references/stamp-blue-green.md) | You implement the stamp-level blue/green traffic shift and decommission |
| [references/pipeline-gates-and-rollback.md](references/pipeline-gates-and-rollback.md) | You design stages, gates, bake times, feature flags, emergency protocol and rollback |
| [references/schema-and-data-changes.md](references/schema-and-data-changes.md) | You change a schema, data format or API contract during a rolling release |
| [assets/release-plan-template.md](assets/release-plan-template.md) | You write the plan for a specific release |
| [assets/schema-change-plan.md](assets/schema-change-plan.md) | You plan an expand/migrate/contract change |

## Sources

- [Deployment and testing for mission-critical workloads](https://learn.microsoft.com/en-us/azure/well-architected/mission-critical/mission-critical-deployment-testing) — ephemeral blue/green stamps, 10 percent initial weight, environments, branching, smoke tests, test types.
- [Architecture strategies for safe deployment practices](https://learn.microsoft.com/en-us/azure/well-architected/operational-excellence/safe-deployments) — progressive exposure, bake time, halting, rollback options, emergency protocols, decommissioning.
- [Develop an incident management practice](https://learn.microsoft.com/en-us/azure/well-architected/design-guides/incident-management) — rollback, fallback, feature-flag bypass and hotfix as mitigations; roll back changes first.
- [Feature management in Azure App Configuration](https://learn.microsoft.com/en-us/azure/azure-app-configuration/concept-feature-management) — switch, rollout and experiment scenarios, kill switch.
- [Parallel Change (Danilo Sato, martinfowler.com)](https://martinfowler.com/bliki/ParallelChange.html) — expand, migrate, contract.
- [az afd origin (Azure CLI reference)](https://learn.microsoft.com/en-us/cli/azure/afd/origin) — weight, priority and enabled-state parameters.
- [Azure Front Door routing methods](https://learn.microsoft.com/en-us/azure/frontdoor/routing-methods) — priority, latency and weight evaluation; weighting at low traffic.
