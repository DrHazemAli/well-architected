---
name: azure-observability
description: >-
  Designs and reviews observability on Azure with Azure Monitor, Application Insights and Log
  Analytics: OpenTelemetry-based instrumentation (Microsoft and Azure Monitor OpenTelemetry
  Distros), distributed tracing, KQL for failures, latency percentiles and dependency errors,
  alerts and action groups, workbooks and Grafana, and telemetry cost control with sampling,
  data collection rules and table plans. Use when the user instruments an app on Azure, writes
  KQL, sets up alerting, or asks why the Log Analytics bill is high.
license: MIT
metadata:
  category: azure
  version: "1.0.0"
  tags: "azure, azure-monitor, application-insights, log-analytics, opentelemetry, kql, alerts, observability, telemetry-cost, workbooks"
---

# Azure Observability

Azure Monitor is the platform; Application Insights is its application performance monitoring
feature; Log Analytics workspaces store the logs and traces that both produce. Good observability
on Azure means instrumenting with OpenTelemetry, landing telemetry in a deliberately designed
workspace, asking questions with KQL, alerting on symptoms users feel, and controlling what you
ingest so the bill stays proportional to the value. This skill gives Microsoft-aligned guidance for
each of those steps.

## When to use

- Instrumenting a new or existing service (App Service, Functions, Container Apps, AKS, VMs) with Application Insights.
- Choosing between the Microsoft OpenTelemetry Distro, the Azure Monitor OpenTelemetry Distro and the classic Application Insights SDKs.
- Writing or reviewing KQL for failure rates, latency percentiles, dependency failures and end-to-end transactions.
- Designing alert rules, action groups and alert processing rules; adopting Azure Monitor Baseline Alerts.
- Designing Log Analytics workspaces (how many, where, who can read what).
- Reducing telemetry cost: sampling, data collection rule transformations, table plans, retention, commitment tiers.

## When not to use

- Vendor-neutral observability strategy, SLOs and logging conventions: use `monitoring-logging`.
- Defining health models and user-flow health for mission-critical workloads: use `health-modeling`.
- Microsoft Sentinel detection engineering and SOC operations: out of scope; this skill only notes where Sentinel changes pricing or retention.
- Deploying the monitoring resources themselves as code: pair this skill with `azure-iac-bicep`.

## Core principles

1. **OpenTelemetry first.** For most code-based server-side scenarios Microsoft recommends the Microsoft OpenTelemetry Distro for .NET, Node.js and Python, and the Azure Monitor OpenTelemetry Distro for Java. Classic Application Insights SDKs are on a retirement path; new code should not start on them.
2. **Workspace-based everything.** Application Insights stores data in a Log Analytics workspace. Query the workspace tables (`AppRequests`, `AppDependencies`, `AppExceptions`, `AppTraces` and so on) and design workspaces as a platform decision, not per app by accident. Start with a single workspace and split only for a stated reason.
3. **Identity over keys.** Use Microsoft Entra authentication for ingestion (`DisableLocalAuth`), managed identities for exporters, and resource-context RBAC for readers. Instrumentation keys and connection strings identify a resource; they are not a security boundary.
4. **Alert on symptoms, diagnose with causes.** Alert on what users feel (failure rate, latency, availability) and on platform health (service health, resource health). Use dependency, exception and resource metrics to diagnose, not to page someone.
5. **Every gigabyte has an owner.** Ingestion is the main cost. Decide what each table is for, give it the cheapest plan that still answers its questions, sample traces, filter at the source or with DCR transformations, and review usage monthly.
6. **Telemetry is production data.** It can contain personal data and secrets. Filter it, restrict access to it and apply retention deliberately.

## Workflow

1. **Establish context.** Ask:
   - Which services and hosting platforms (App Service, Functions, Container Apps, AKS, VMs, on-premises)?
   - Languages and frameworks; is any classic Application Insights SDK already in use?
   - Existing workspaces, Sentinel usage, data residency and tenant boundaries.
   - Who needs to read telemetry (app teams, platform team, security) and with what scope?
   - Daily ingestion volume today, if known, and any budget target.
   - Required retention (operational, compliance, audit).
2. **Design the workspace topology.** Apply the workspace design criteria: single workspace by default; separate workspaces for different tenants, data residency, operational ownership boundaries or Sentinel cost isolation. Set access control mode to use resource or workspace permissions, and plan table-level RBAC for sensitive tables. See [references/cost-control.md](references/cost-control.md).
3. **Instrument the apps.** Pick the distro per language, configure the connection string via `APPLICATIONINSIGHTS_CONNECTION_STRING`, set `OTEL_SERVICE_NAME` (cloud role name) and resource attributes, enable Entra ingestion with a managed identity, and decide sampling up front. Do not run a classic SDK and a distro in the same process. See [references/instrumentation.md](references/instrumentation.md).
4. **Verify correlation.** Confirm that a request through two or more services appears as one end-to-end transaction (same `OperationId`) and that the application map shows each role with its dependencies. Fix missing role names and broken context propagation before writing alerts.
5. **Write the core queries.** Produce KQL for failure rate by operation, latency percentiles, top failing dependencies, top exceptions and a transaction drill-down. Store them as functions or in a workbook. See [references/kql-queries.md](references/kql-queries.md).
6. **Design alerting.** Define a small set of symptom alerts per service, service health and resource health alerts per subscription, and recommended or AMBA alerts for the platform. Route through action groups; use alert processing rules for maintenance windows. See [references/alerts-and-dashboards.md](references/alerts-and-dashboards.md).
7. **Build the views.** Workbooks for investigations and reports, dashboards or Grafana for at-a-glance operations, Power BI only for business reporting.
8. **Control cost.** Measure ingestion by table and by resource, apply sampling, move verbose tables to Basic or Auxiliary where their queries allow, add DCR transformations, set retention per table, and consider commitment tiers. Set a daily cap only as a safety net, with an alert before it is hit.
9. **Produce the deliverables:** a workspace design note, instrumentation settings per service, a KQL query pack, an alert catalog (rule, signal, threshold, severity, action group, owner), and a cost review with the top tables and the action for each.

## Decision guide

| Question | Prefer | Instead of | Why |
|---|---|---|---|
| New .NET, Node.js or Python service | Microsoft OpenTelemetry Distro | Classic Application Insights SDK | Current recommendation; classic SDKs are retiring |
| New Java service | Azure Monitor OpenTelemetry Distro (Java agent) | Classic SDK | Microsoft's recommended path for Java |
| Already on the Azure Monitor OpenTelemetry Distro | Keep it; no action required | Rewriting immediately | Docs state existing users need no action; migrate when convenient |
| Telemetry volume too high for traces | Head sampling in the distro (fixed-percentage or rate-limited) | Ingestion sampling | Saves network and processing; ingestion sampling is a fallback |
| Verbose debug or audit logs rarely queried | Basic or Auxiliary table plan | Analytics plan | Lower ingestion price; trade query cost and features |
| Data you must alert on or use in dashboards | Analytics plan | Basic or Auxiliary | Full alerting and query features |
| Drop or trim columns before storage | DCR transformation | Post-ingestion purge | You are not charged to store what you drop (subject to the 50% filtering rule) |
| Cost predictability at steady high volume | Commitment tier | Pay-as-you-go | Discounted rate for a committed daily volume |
| Stop runaway ingestion | Daily cap plus alert at about 90% | Relying on the cap to reduce cost | Cap stops collection; Microsoft does not position it as a cost-reduction method |
| Paging signal for a web API | Failure rate and latency percentile alert | CPU alert | Symptoms users feel; CPU is diagnostic |
| Same rule across many resources | One metric alert rule scoped to many resources | One rule per resource | Fewer rules to manage |
| Rich, parameterized investigation reports | Azure Workbooks | Static dashboards | Interactive, combine logs and metrics |
| Ops wall with external data sources | Azure Managed Grafana | Workbooks | Multi-source, Grafana ecosystem |
| Business KPIs for non-engineers | Power BI | Workbooks | Right audience and tooling |

## Patterns and anti-patterns

### Instrument once, configure by environment

```csharp
// .NET with the Microsoft OpenTelemetry Distro (package: Microsoft.OpenTelemetry)
using Azure.Identity;
using Microsoft.OpenTelemetry;

var builder = WebApplication.CreateBuilder(args);
builder.UseMicrosoftOpenTelemetry(o =>
{
    o.Exporters = ExportTarget.AzureMonitor;
    o.AzureMonitor.Credential = new DefaultAzureCredential(); // Entra ingestion
});
var app = builder.Build();
```

The connection string comes from `APPLICATIONINSIGHTS_CONNECTION_STRING`; the role name from
`OTEL_SERVICE_NAME`. Both are set per environment by infrastructure code, never hard-coded.

### Failure rate that respects sampling

```kusto
AppRequests
| where TimeGenerated > ago(1h)
| summarize total = sum(ItemCount), failed = sumif(ItemCount, Success == false) by AppRoleName, OperationName
| extend failureRatePct = round(100.0 * failed / total, 2)
| order by failed desc
```

Use `sum(ItemCount)` instead of `count()` whenever data may be sampled; each retained record
represents `ItemCount` original items.

### Do and don't

- ✅ One workspace per environment or boundary, chosen by the workspace design criteria.
- ✅ `OTEL_SERVICE_NAME` set for every service so the application map and `AppRoleName` are meaningful.
- ✅ Entra-only ingestion (`DisableLocalAuth`) and the Monitoring Metrics Publisher role for the app identity.
- ✅ Alert rules and action groups defined in Bicep with owners and runbook links.
- ✅ Monthly review of the `Usage` table by `DataType`.
- ❌ A classic Application Insights SDK and an OpenTelemetry distro initialized in the same app.
- ❌ `count()` on sampled tables for rates or totals.
- ❌ Every diagnostic category enabled "just in case".
- ❌ Paging on CPU or memory thresholds without a user-facing symptom.
- ❌ Debug-level logging left on in production with no sampling or filtering.
- ❌ Secrets, tokens or full request bodies in log messages or span attributes.

## Checklist

- [ ] Workspace topology documented; access control mode uses resource or workspace permissions.
- [ ] Each service uses a supported OpenTelemetry distro; no classic SDK on new code.
- [ ] `APPLICATIONINSIGHTS_CONNECTION_STRING` and `OTEL_SERVICE_NAME` set per environment.
- [ ] Application Insights has local authentication disabled; app identities hold Monitoring Metrics Publisher.
- [ ] End-to-end transaction verified across at least two services.
- [ ] Sampling decision recorded (type, rate) and queries use `ItemCount`.
- [ ] Core KQL queries saved (failures, percentiles, dependencies, exceptions, transaction).
- [ ] Symptom alerts per service with severity, action group and runbook link.
- [ ] Service health and resource health alerts per subscription.
- [ ] Platform alerts from recommended rules or Azure Monitor Baseline Alerts.
- [ ] Alert processing rules for planned maintenance.
- [ ] Ingestion by table reviewed; table plans and retention set per table.
- [ ] DCR transformations or source filtering for noisy data.
- [ ] Daily cap (if used) with an alert before it is reached.
- [ ] Workbooks or dashboards owned and stored as code.
- [ ] Personal data and secrets filtered from telemetry.

## Sharp edges

- **Two distro names.** The Microsoft OpenTelemetry Distro (packages `Microsoft.OpenTelemetry`, `@microsoft/opentelemetry`, `microsoft-opentelemetry`) is now recommended for .NET, Node.js and Python; the Azure Monitor OpenTelemetry Distro remains for Java and for existing apps. Do not initialize both.
- **Default sampling may already be on.** The Microsoft distro for .NET, Node.js and Python applies rate-limited sampling by default. If counts look low, check `ItemCount` before blaming the app.
- **Metrics are not sampled; traces are.** Compare metric-based charts and log-based counts with that in mind.
- **Trace-based log sampling** is on by default in .NET and off in Node.js and Python for the Microsoft distro; logs tied to dropped traces may disappear.
- **Daily cap is not a cost strategy.** When it is reached, collection stops for the rest of the day, including data you need during an incident.
- **Filtering more than half with transformations** is charged for the portion above 50%. Filter at the source when you can.
- **Table plan switches** are limited to once per week per table; Basic and Auxiliary tables have query charges and reduced alerting support.
- **Retention beyond the included period** is charged. Analytics tables include 30 days (90 days for Application Insights and Sentinel-enabled workspaces).
- **Log alert cost scales with frequency.** A 1-minute log alert over a large table costs more than a 5-minute one and may not be more useful.
- **Classic `requests` versus `AppRequests`.** Queries scoped to the Application Insights resource use the classic table names; queries scoped to the workspace use `App*` names. Keep alert queries consistent with their scope.
- **Role propagation and token audience.** Entra ingestion uses the `https://monitor.azure.com` audience; a missing role assignment silently drops telemetry from the app's point of view.

## Related skills

- `monitoring-logging` for vendor-neutral logging, metrics and tracing practices.
- `health-modeling` and `mission-critical-operations` for health models and operational runbooks.
- `azure-well-architected` for the Operational Excellence and Cost Optimization pillars.
- `azure-iac-bicep` to deploy workspaces, components, alerts and action groups as code.
- `azure-app-hosting` for platform-specific instrumentation on App Service, Functions, Container Apps and AKS.
- `azure-ai-apps` for tracing generative AI calls and agents.
- `reliability-engineering` for SLOs and error budgets that drive alert thresholds.

## Reference files

| File | Contents |
|---|---|
| [references/instrumentation.md](references/instrumentation.md) | Distro choice, setup snippets (.NET, Python, Node.js), configuration, Entra ingestion, sampling, span mapping |
| [references/kql-queries.md](references/kql-queries.md) | Query pack: failures, percentiles, dependencies, exceptions, transactions, sampling check, usage |
| [references/alerts-and-dashboards.md](references/alerts-and-dashboards.md) | Alert types, action groups, processing rules, AMBA, Bicep for alerts, visualization choices |
| [references/cost-control.md](references/cost-control.md) | Workspace design, table plans, DCR transformations, retention, commitment tiers, cost review |

## Sources

- https://learn.microsoft.com/azure/azure-monitor/app/opentelemetry-overview
- https://learn.microsoft.com/azure/azure-monitor/app/opentelemetry-enable
- https://learn.microsoft.com/azure/azure-monitor/app/opentelemetry-configuration
- https://learn.microsoft.com/azure/azure-monitor/app/opentelemetry-add-modify
- https://learn.microsoft.com/azure/azure-monitor/app/opentelemetry-sampling
- https://learn.microsoft.com/azure/azure-monitor/app/azure-ad-authentication
- https://learn.microsoft.com/azure/azure-monitor/reference/queries/apprequests
- https://learn.microsoft.com/azure/azure-monitor/reference/tables/appexceptions
- https://learn.microsoft.com/azure/azure-monitor/logs/analyze-usage
- https://learn.microsoft.com/azure/azure-monitor/logs/data-platform-logs
- https://learn.microsoft.com/azure/azure-monitor/logs/cost-logs
- https://learn.microsoft.com/azure/azure-monitor/logs/workspace-design
- https://learn.microsoft.com/azure/azure-monitor/fundamentals/best-practices-cost
- https://learn.microsoft.com/azure/azure-monitor/alerts/alerts-overview
- https://learn.microsoft.com/azure/azure-monitor/alerts/action-groups
- https://learn.microsoft.com/azure/well-architected/service-guides/azure-log-analytics
- https://learn.microsoft.com/azure/templates/microsoft.insights/scheduledqueryrules
- https://learn.microsoft.com/azure/templates/microsoft.insights/actiongroups
