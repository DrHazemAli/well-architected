# Alerts, action groups and dashboards

## Alert rule types

| Type | Signal | Typical use | Notes |
|---|---|---|---|
| Metric alert | Platform or custom metrics | Resource saturation, request rate, availability | Can use dynamic thresholds; one rule can cover many resources of one type in a region |
| Log search alert | KQL over a workspace or Application Insights | Failure rate, latency percentiles, business conditions | Cost depends on evaluation frequency and data scanned |
| Simple log search alert | Single-record conditions on logs | Specific log lines | Works with Basic-plan tables |
| Activity log alert | Control-plane operations, service health, resource health | Deletions, policy events, Azure incidents | Service health and resource health alerts are free |
| Smart detection | Application Insights anomaly detection | Failure anomalies | Review and route like other alerts |
| Prometheus alert | Managed Prometheus metrics | AKS and container workloads | Rule groups in Azure Monitor workspace |

Alerts are stateful (fire once, then resolve) or stateless (fire on every evaluation) depending on
type and settings. Metric alerts resolve after the condition is false for three consecutive checks.
Fired alerts are kept for 30 days.

## Action groups

An action group is a reusable list of notifications and actions: email, SMS, push and voice;
Azure Functions, Logic Apps, Automation runbooks; ITSM connectors; webhook and secure webhook;
Event Hubs. Recommendations:

- Few, well-named action groups per audience (for example `ag-orders-oncall`, `ag-platform`).
- Use the common alert schema so downstream automation parses one format.
- Prefer secure webhook (Entra-authenticated) over plain webhooks for automation endpoints.
- Use Logic Apps for routing to chat tools or enrichment rather than many email receivers.

## Alert processing rules

Apply after rules fire to suppress notifications (maintenance windows) or add action groups to
many rules at once (for example, add the platform team to every Sev0 in a subscription). Scope by
subscription, resource group or resource, and filter by severity, rule or resource type.

## What to alert on

Per service (symptoms):

- Failure rate above an SLO-derived threshold over 5 to 15 minutes.
- Latency percentile (p95 or p99) above threshold.
- Availability test failures from multiple locations.
- Queue or backlog age for asynchronous processing (dead-letter count growing, consumer lag).

Per subscription (platform):

- Service health alerts for the regions and services you use.
- Resource health alerts for critical resources.
- Activity log alerts for deletes or role assignment changes on critical scopes.

Platform baselines:

- **Recommended alert rules** in the portal for VMs, AKS and Log Analytics workspaces.
- **Azure Monitor Baseline Alerts (AMBA)**: Microsoft guidance and Azure Policy initiatives that deploy recommended alerts at scale across landing zones (aka.ms/amba).

Good practice from Microsoft guidance: use dynamic thresholds where baselines vary, cover many
resources with one rule where possible, add custom properties to carry runbook links and owners,
and avoid running log alerts more often than the decision requires.

## Bicep example: log search alert with an action group

The query relies on the rule's `windowSize` for the time range, so it has no `TimeGenerated`
filter of its own. The rule is scoped to the workspace, so it uses workspace table names.

```bicep
param location string = resourceGroup().location
param workspaceId string
param opsEmail string

resource actionGroup 'Microsoft.Insights/actionGroups@2023-01-01' = {
  name: 'ag-orders-oncall'
  location: 'global'
  properties: {
    groupShortName: 'orders'          // max 12 characters
    enabled: true
    emailReceivers: [
      {
        name: 'oncall-email'
        emailAddress: opsEmail
        useCommonAlertSchema: true
      }
    ]
  }
}

resource failureRateAlert 'Microsoft.Insights/scheduledQueryRules@2023-12-01' = {
  name: 'orders-api-failure-rate'
  location: location
  kind: 'LogAlert'
  properties: {
    enabled: true
    severity: 1
    evaluationFrequency: 'PT5M'
    windowSize: 'PT15M'
    scopes: [
      workspaceId
    ]
    criteria: {
      allOf: [
        {
          query: '''
AppRequests
| where AppRoleName == "orders-api"
| summarize total = sum(ItemCount), failed = sumif(ItemCount, Success == false)
| extend failureRatePct = 100.0 * failed / total
'''
          timeAggregation: 'Average'
          metricMeasureColumn: 'failureRatePct'
          operator: 'GreaterThan'
          threshold: 5
          failingPeriods: {
            numberOfEvaluationPeriods: 1
            minFailingPeriodsToAlert: 1
          }
        }
      ]
    }
    autoMitigate: true
    actions: {
      actionGroups: [
        actionGroup.id
      ]
    }
  }
}
```

Schema notes: `severity` is 0 (most severe) to 4; `operator` accepts `Equals`, `GreaterThan`,
`GreaterThanOrEqual`, `LessThan`, `LessThanOrEqual` and `GreaterOrLessThan`; `timeAggregation`
accepts `Average`, `Count`, `Maximum`, `Minimum` and `Total`; `kind` is `LogAlert`,
`SimpleLogAlert` or `LogToMetric`. Newer API versions exist; check the template reference before
pinning.

## Visualization choices

| Tool | Use for | Notes |
|---|---|---|
| Azure Workbooks | Investigations, runbooks with live data, reports mixing logs and metrics | Parameterized, can be deployed as code, works with Arc and hybrid data |
| Azure dashboards | Simple pinned tiles for at-a-glance status | Limited interactivity |
| Dashboards with Grafana in the Azure portal | Grafana dashboards over Azure data sources | Preview at the time of writing; no extra cost |
| Azure Managed Grafana | Multi-source operations dashboards, external data sources, private networking | Managed service with managed identity support |
| Power BI | Business KPIs and long-range reporting | Not for incident response |

Keep workbooks and dashboards in source control, review them with the service owners, and
delete ones nobody opens.
