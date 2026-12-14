---
name: health-modeling
description: >-
  Builds layered health models for mission-critical workloads: user and system flows, components
  and dependencies, Healthy/Degraded/Unhealthy states with thresholds, propagation rules, health
  endpoints, telemetry queries that compute health, dashboards and health-driven alerts and
  automation, with an Azure Monitor implementation. Use when the user asks for a health model,
  health endpoint, health checks, health score, traffic-light dashboard, alert noise reduction or
  "is my system healthy".
license: MIT
metadata:
  category: mission-critical
  version: "1.0.0"
  tags: "mission-critical, health model, observability, health endpoint, azure monitor, kql, alerting, sre"
---

# Health Modeling

A health model turns raw monitoring data into a statement a person or a machine can act on:
"checkout is Degraded because the order queue is backing up". It combines monitoring data
(metrics, logs, traces, probes) with domain knowledge (business requirements, architecture,
dependencies). Good looks like this: every critical flow has a defined Healthy, Degraded and
Unhealthy state with thresholds the business agreed; states roll up from resources through
components to flows; the same model drives the global load balancer's probes, the dashboard and
the alerts; and nobody gets paged for a CPU spike that users never felt.

## When to use

- Defining what "healthy" means for a workload, flow or component.
- Designing health endpoints that a global load balancer uses to remove a stamp from rotation.
- Writing queries that compute health states from telemetry.
- Replacing resource-by-resource alerts with health-state alerts.
- Building an operations dashboard or wiring health to automated actions.

## When not to use

- Choosing SLIs/SLOs and error budgets in general: use `reliability-engineering`.
- Setting up logging, tracing and metrics pipelines: use `monitoring-logging` or
  `azure-observability`.
- Configuring the global load balancer itself: use `global-traffic-routing`.
- Testing that the model reacts correctly to failure: use `resilience-testing` (this skill defines
  what the tests should observe).

## Core principles

1. **Health is relative.** The same metric means different things for different entities: a
   CPU-bound service and a memory-bound service have different health signals.
2. **Start from flows.** Model user and system flows first, then roll each flow's health up from
   its components, which get their state from signals.
3. **Three states, defined and measurable.** Healthy (meets expectations), Degraded (less than
   healthy, potential problems), Unhealthy (critical, needs immediate attention). A score is
   allowed when you need more granularity.
4. **Not all failures are equal.** Distinguish transient, recoverable failures from a true
   disaster; a dependency with a working fallback degrades its parent, it does not break it.
5. **Health checks report their own ability to serve.** A service's check covers what it needs to
   do its job, not decoupled dependencies, or you cannot tell which service failed.
6. **Alert on state changes, not on raw signals.** Aggregating many signals into one state cuts
   alert noise.
7. **The model is code.** Version it with the workload, review it when the workload changes, and
   test it with load and chaos.

## Workflow

### 1. Gather inputs (ask)

- The critical flows and their targets (from `mission-critical-architecture`), with business
  impact and escalation path for each.
- The architecture: components, platform resources, dependencies, and which are required, have a
  fallback, or do not affect the outcome.
- Redundancy model per flow: active-active with automatic failover, active-active with regional
  affinity, or active-passive.
- What telemetry exists today: metrics, logs, traces, probes, alerts, and where they land.

### 2. Draw the layered model

Four tiers: workload → flows → application components → platform resources. Fill in
[assets/health-model-template.yaml](assets/health-model-template.yaml). For each edge record the
impact type: **required** (passes state unchanged), **fallback** (Unhealthy child makes parent at
most Degraded), or **none** (visible but does not change parent).

### 3. Choose signals and thresholds per entity

- Start with a few signals per entity that show whether it delivers its expected outcome; remove
  signals that do not improve the model.
- Include SLIs as signals. For accept-now, complete-later flows, measure both **acceptance**
  (latency the user waits) and **completion** (queue depth, oldest message age).
- Set thresholds that reflect the normal pattern (time of day, season). Use dynamic thresholds
  for metrics that fluctuate regularly.
- Define Degraded and Unhealthy thresholds for each signal. Document a reason for each number.

### 4. Define roll-up rules

- Default: parent takes the worst state of its required children.
- Fallback dependency: cap at Degraded. An open circuit breaker is not a fallback on its own.
- Redundant regions: count healthy regions against a policy (for example, three regions:
  Degraded when one fails, Unhealthy when the rest cannot carry the load).
- Active-passive: track standby readiness separately; an unavailable standby makes the system
  Degraded, not Unhealthy.
- Keep non-production test results out of production flow states (separate model or no impact).

### 5. Implement

- Health endpoints per stamp: shallow liveness, deep readiness for the stamp's required
  dependencies. See [references/health-endpoints.md](references/health-endpoints.md).
- Health computation: KQL queries or Azure Monitor health models. See
  [references/azure-implementation.md](references/azure-implementation.md).
- Send diagnostics from every resource to one log sink; enforce it with Azure Policy.
- Dashboard: state names with colour (green/amber/red), not colour alone; role-specific views.

### 6. Wire actions

- Unhealthy stamp readiness → global load balancer removes the stamp (automatic via probes).
- Flow state change → alert to the flow owner and on-call through the incident tooling.
- Known conditions → automated remediation (scale out, restart, fail over), with a runbook link.
- Deployment gates read the model: a new stamp must be Healthy before it gets traffic
  (`zero-downtime-deployment`).

### 7. Validate and maintain

- Break dependencies in pre-production and check the right nodes change (`resilience-testing`).
- Review signals, thresholds and dependencies when the workload changes.
- Keep health history about 30 days; archive longer only together with the model's configuration.

## Decision guide

| If… | Prefer… | Because… |
|-----|---------|----------|
| Load balancer decides whether a stamp gets traffic | Deep readiness endpoint covering the stamp's required dependencies | Removes the whole stamp when a critical tier fails, instead of routing around one component |
| Container orchestrator decides whether to restart a process | Shallow liveness endpoint, no dependency checks | A dependency outage should not trigger restart storms |
| Dependency has a working fallback (cache → database) | Fallback impact: cap parent at Degraded | Service is reduced, not stopped |
| Dependency is a background job that does not affect the flow | No-impact edge, alert its owner directly | Keeps the flow state honest |
| Metric has strong daily/seasonal pattern | Dynamic thresholds | Static thresholds misfire at peaks and troughs |
| Deep checks are expensive and probed from many edge locations | Cache the result briefly, size the TTL to the acceptable detection delay | Probe volume from a global load balancer can be high |
| Several teams own parts of the system | Model of models; each team owns its model | Application models reference shared platform health without copying it |
| You need a managed graph, roll-up and alerting on Azure | Azure Monitor health models | Built-in impact and roll-up settings, action groups, 30-day history |
| You need full control or the managed feature is not available to you | KQL queries + workbook + scheduled query alerts | Works with any Log Analytics workspace |

## Patterns and anti-patterns

```text
✅ "Checkout: Degraded — Order queue oldest message 4 min (threshold 2 min). Payments Healthy."
❌ Twelve separate alerts: Service Bus active messages, CPU on 3 nodes, 2 pod restarts, ...

✅ /health/stamp returns 503 when the stamp cannot reach its data store replica, so the global
   load balancer drains the whole stamp.
❌ /health returns 200 if the process is up. The stamp keeps receiving traffic it cannot serve.

✅ Liveness checks the process only; readiness checks required dependencies with per-check
   timeouts.
❌ Liveness calls the database. A database blip restarts every pod in every stamp at once.

✅ Thresholds come from the flow's SLO ("95% of requests under 500 ms").
❌ Thresholds copied from a default template ("CPU > 80%") with no link to user experience.
```

## Checklist

- [ ] Every critical flow appears in the model with an owner and escalation path.
- [ ] Every entity has defined Healthy/Degraded/Unhealthy thresholds with a stated reason.
- [ ] Every edge has an impact type (required, fallback, none).
- [ ] Redundant regions or standby readiness have an explicit roll-up policy.
- [ ] Stamp readiness endpoint covers required dependencies and is used by the global probes.
- [ ] Liveness endpoints do not call dependencies.
- [ ] Health endpoints are protected (network restriction or authentication) and return minimal
      detail.
- [ ] All resources send diagnostics to the agreed sink, enforced by policy.
- [ ] Alerts fire on flow or component state changes, routed to owners, with runbook links.
- [ ] Dashboard shows state names, not colour only.
- [ ] Model is in source control and has been validated by fault injection.

## Sharp edges

- **Deep probe on a flaky dependency removes healthy stamps** — a slow optional dependency makes
  readiness fail. Bound each check with a timeout, exclude optional dependencies, report Degraded
  (still 200) for non-critical ones.
- **All stamps report Unhealthy at once** — a shared dependency (global data store, identity)
  fails. Azure Front Door then treats all origins as unhealthy and round-robins across all of
  them. Detect this case separately; it is a global incident, not a stamp problem.
- **Cached health hides failure** — a cached result keeps reporting Healthy after the dependency
  failed. Size the cache TTL against the acceptable detection delay.
- **Probe traffic is load** — every Front Door edge location probes each origin; heavy deep checks
  multiply. Use HEAD where possible and keep checks cheap.
- **Test results pollute production health** — load or chaos results in pre-production flip
  production flow states. Keep them in a separate model or with no impact.
- **Model drifts from the system** — new dependencies are not in the model. Review it in every
  architecture change and use discovery rules where the tooling supports them.

## Related skills

- `reliability-engineering` — SLIs/SLOs and error budgets that feed the thresholds.
- `azure-observability` and `monitoring-logging` — telemetry collection the model consumes.
- `global-traffic-routing` — how probes use the readiness endpoint.
- `zero-downtime-deployment` — health as a deployment gate.
- `resilience-testing` — validating the model under failure.
- `mission-critical-operations` — alert routing, runbooks and automated remediation.

## Reference files

| File | Read it when |
|------|--------------|
| [references/model-design.md](references/model-design.md) | You define entities, signals, thresholds and roll-up rules |
| [references/health-endpoints.md](references/health-endpoints.md) | You implement liveness/readiness endpoints for stamps |
| [references/azure-implementation.md](references/azure-implementation.md) | You compute health with KQL or Azure Monitor health models and wire alerts |
| [assets/health-model-template.yaml](assets/health-model-template.yaml) | You need a starting template for the model |

## Sources

- [Health modeling for workloads](https://learn.microsoft.com/en-us/azure/well-architected/design-guides/health-modeling) — terms, states, layered model, propagation and redundancy rules, alerts, visualization, Azure Monitor health models.
- [Azure Monitor health models overview](https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/overview) — capabilities, signal types, pricing basis, creation options.
- [Health Endpoint Monitoring pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/health-endpoint-monitoring) — shallow vs deep checks, status codes, security, caching.
- [Health checks in ASP.NET Core](https://learn.microsoft.com/en-us/aspnet/core/host-and-deploy/health-checks) — status code mapping, tags, predicates, authorization.
- [Networking and connectivity for mission-critical workloads](https://learn.microsoft.com/en-us/azure/well-architected/mission-critical/mission-critical-networking-connectivity) — custom health endpoint per stamp for Front Door probes.
- [Azure Front Door health probes](https://learn.microsoft.com/en-us/azure/frontdoor/health-probes) — probe volume, 200 OK rule, all-unhealthy behaviour.
- [Application design of mission-critical workloads](https://learn.microsoft.com/en-us/azure/well-architected/mission-critical/mission-critical-application-design) — per-service health checks, correlation IDs.
- [Operational procedures for mission-critical workloads](https://learn.microsoft.com/en-us/azure/well-architected/mission-critical/mission-critical-operational-procedures) — unified data sink, health model use in operations.
