# Implementing the health model on Azure

Two routes. Pick one per workload; do not run both as sources of truth.

| Route | Use when | You get |
|-------|----------|---------|
| Azure Monitor health models | You want a managed graph with roll-up, alerts and history | Entities, signals, impact and roll-up settings, action-group alerts, 30-day timeline, discovery rules, IaC support |
| KQL in Log Analytics + workbook + scheduled query alerts | You need full control, cross-cloud data, or the managed feature is not available to you | Any logic you can express in KQL |

Check the current release status of Azure Monitor health models before production use; Microsoft's
Health Endpoint Monitoring pattern page links to it as a preview feature.

## Prerequisites for either route

- Every resource sends diagnostic logs and metrics to the agreed Log Analytics workspace(s).
  Enforce with Azure Policy so new resources cannot skip it.
- Workspace-based Application Insights with distributed tracing; correlation IDs on every call.
- A global workspace for global resources (for example Front Door logs including health probe
  logs) and a clear way to query across regional workspaces.

## Route 1: Azure Monitor health models

Concepts to map from your design:

| Your design | Health models feature |
|-------------|----------------------|
| Workload root | Root entity |
| Flows, components | Generic entities |
| Azure resources | Resource entities, added manually or by discovery rules |
| Signals | Azure resource metrics, Log Analytics queries, PromQL queries, Azure Resource Health, or health reports you send; each with Degraded and Unhealthy thresholds |
| Required edge | Impact **Standard** (passes state unchanged) |
| Fallback edge | Impact **Limited** (ignores Degraded child, passes Unhealthy as Degraded) |
| No-impact edge | Impact **Suppressed** |
| Worst-of roll-up | Dependency setting **Worst of** |
| "N of M regions healthy" | **Healthy limit** or **Not-healthy limit** roll-up |
| Availability target | Health objective (only Unhealthy time counts as downtime) |
| Team-owned sub-models | Nested health models |
| Deployment markers | Data annotations on the timeline |

Operational notes from Microsoft's guidance:

- Deploy the health model in a different region and subscription from the resources it monitors,
  so it survives the failure it is meant to show.
- The model reads telemetry through its managed identity; use a user-assigned identity when its
  lifecycle must be independent. Grant it read access to every signal source.
- Use dynamic thresholds for metrics that fluctuate regularly.
- Alerts fire when an entity becomes Degraded or Unhealthy and use Azure Monitor action groups.
- Billing is based on the signals monitored; check the Azure Monitor pricing page before adding
  many signals.
- Create and update models with Bicep, ARM, Terraform, CLI or PowerShell, and keep them in the
  workload repository.

## Route 2: KQL

### Component health from request telemetry

```kusto
// Component health over the last 5 minutes from workspace-based Application Insights.
// Thresholds come from the flow SLOs; document why each number was chosen.
let window = 5m;
let minRequests = 50;            // below this, state is Unknown (too little data)
let latencyDegradedMs = 500;
let latencyUnhealthyMs = 2000;
let errorDegradedPct = 1.0;
let errorUnhealthyPct = 5.0;
AppRequests
| where TimeGenerated > ago(window)
| summarize Requests = count(),
            Failed = countif(Success == false),
            P95Ms = percentile(DurationMs, 95)
          by Component = AppRoleName
| extend ErrorPct = round(100.0 * Failed / Requests, 2)
| extend LatencyScore = case(P95Ms >= latencyUnhealthyMs, 2, P95Ms >= latencyDegradedMs, 1, 0),
         ErrorScore   = case(ErrorPct >= errorUnhealthyPct, 2, ErrorPct >= errorDegradedPct, 1, 0)
| extend Score = iff(Requests < minRequests, -1, max_of(LatencyScore, ErrorScore))
| extend HealthState = case(Score == 2, "Unhealthy", Score == 1, "Degraded",
                            Score == 0, "Healthy", "Unknown")
| project Component, Requests, ErrorPct, P95Ms, HealthState
```

### Roll-up to flows

```kusto
let ComponentHealth = AppRequests
    | where TimeGenerated > ago(5m)
    | summarize Failed = countif(Success == false), Requests = count(),
                P95Ms = percentile(DurationMs, 95) by Component = AppRoleName
    | extend Score = max_of(
        case(P95Ms >= 2000, 2, P95Ms >= 500, 1, 0),
        case(100.0 * Failed / Requests >= 5.0, 2, 100.0 * Failed / Requests >= 1.0, 1, 0));
// Edges from the health model: Required or Fallback.
let FlowMap = datatable(Flow:string, Component:string, Impact:string) [
    "Place order", "frontend",        "Required",
    "Place order", "order-api",       "Required",
    "Place order", "recommendations", "Fallback"
];
FlowMap
| join kind=leftouter ComponentHealth on Component
| extend Score = coalesce(Score, 1)                         // no data: treat as Degraded
| extend Effective = iff(Impact == "Fallback", min_of(Score, 1), Score)
| summarize FlowScore = max(Effective) by Flow
| extend FlowState = case(FlowScore == 2, "Unhealthy", FlowScore == 1, "Degraded", "Healthy")
```

Generate `FlowMap` from the model file in source control rather than editing it by hand, so the
query and the model cannot drift.

### Queue completion health

Asynchronous flows need completion signals (queue depth, oldest message age, dead letters). Use the
messaging service's platform metrics as signals with Degraded/Unhealthy thresholds, and combine them
with the acceptance (request) signals above.

### Alerts and dashboard

- Scheduled query alert rule per flow: fire when `FlowState` changes to Degraded or Unhealthy.
  Route through action groups to the flow owner and on-call.
- Azure Monitor workbook: one tile per flow with the state name and colour, drill-down to
  components, a timeline with deployment markers.

## Wiring health to actions

| State change | Action | Mechanism |
|--------------|--------|-----------|
| Stamp readiness Unhealthy | Stop routing to the stamp | Front Door origin probes against `/health/stamp` |
| Flow Degraded | Notify owner, attach runbook | Action group |
| Known condition (for example backlog above threshold) | Scale out consumers | Autoscale rule or automation triggered by the alert |
| New stamp not Healthy during release | Halt the traffic ramp, roll back | Pipeline gate queries the model (`zero-downtime-deployment`) |
| All stamps Unhealthy | Declare a major incident, check global dependencies | Separate global alert |

## Keeping it honest

- Annotate deployments and incidents on the timeline so state changes can be explained.
- After each incident, check whether the model changed state before users noticed. If not, add or
  tune a signal.
- During load and chaos tests, verify the expected nodes change state (see `resilience-testing`).
