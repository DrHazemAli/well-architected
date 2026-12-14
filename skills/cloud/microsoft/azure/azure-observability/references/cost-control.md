# Workspace design and telemetry cost control

Prices change and differ by region and agreement. This file explains the levers; get current
numbers from the Azure Monitor pricing page or the pricing calculator, never from memory.

## Workspace design

Start with a **single workspace** and add workspaces only for a stated reason:

| Reason to split | Example |
|---|---|
| Different Microsoft Entra tenants | Managed service provider, separate corporate tenants |
| Data residency or sovereignty | EU data must stay in an EU region |
| Operational ownership | Separate teams with separate cost centers and no shared queries |
| Microsoft Sentinel cost isolation | Sentinel pricing applies to the whole workspace; keep operational data out if it does not need Sentinel |
| Very different retention or plan needs | Usually solved per table instead of per workspace |

Access:

- Set the access control mode to **use resource or workspace permissions** so app teams read their own resources' data with resource-scoped RBAC.
- Use table-level RBAC for sensitive tables.
- Prefer Microsoft Entra authentication over API keys for query access; audit queries where required.

Reliability and security (Well-Architected service guide for Log Analytics):

- Consider data export or log multicasting to a second region if telemetry loss during a regional outage is unacceptable.
- Customer-managed keys require a dedicated cluster.
- Use Azure Monitor Private Link Scope for private ingestion and query.
- Use Azure Policy to audit workspace settings (local auth, network access, retention).

## Table plans

| Plan | Ingestion price | Query | Alerts | Typical data |
|---|---|---|---|---|
| Analytics | Standard | Included | Full | Data you alert on, dashboards, investigations |
| Basic | Reduced | Charged per query | Simple log alerts | High-volume debug or verbose logs queried occasionally |
| Auxiliary | Minimal | Charged, slower | None | Audit and compliance data rarely queried |

- All tables support Analytics; data collection rule-based custom tables support all plans. Check which built-in tables support Basic or Auxiliary before planning.
- You can switch a table's plan once per week.
- Analytics retention includes 30 days (90 days for Application Insights data and Sentinel-enabled workspaces) and can be extended; total retention, including long-term retention, can reach 12 years.
- Long-term retention data is reached with search jobs or restore, both charged.
- Summary rules can aggregate high-volume data into a smaller Analytics table for dashboards and alerts.

## Data collection rules and transformations

- Data collection rules (DCRs) define what Azure Monitor Agent and other pipelines collect and where it goes. Collect only the counters, event IDs and log levels you use.
- **Transformations** run KQL at ingestion to drop rows, remove or mask columns, or route to another table.
- A **workspace transformation DCR** (one per workspace) applies to tables ingested through legacy paths such as diagnostic settings.
- Filtering cost rule: if a transformation drops more than 50% of incoming data, the amount above 50% is charged as data processing. Formula: `[GB dropped] - ([GB incoming] / 2)`. Example: 20 GB in, 12 GB dropped gives 2 GB charged for processing and 8 GB charged for ingestion.
- No transformation processing charge applies to Analytics tables in Sentinel-enabled workspaces; Auxiliary tables have a processing charge on all incoming data.
- Prefer filtering at the source (agent DCR, application log level, sampling) when it is possible; it saves network and processing.

Example transformation that keeps warnings and above and removes a column:

```kusto
source
| where SeverityLevel >= 2
| project-away Properties
```

(Column names depend on the destination table; test transformations on a copy first.)

## Diagnostic settings

- Send only the categories you use. Some resource logs are very high volume (for example, verbose data plane logs).
- Prefer resource-specific destination tables where the service supports them.
- Metrics exported via diagnostic settings duplicate data you can already query as platform metrics; export only if you need them in logs.

## Pricing levers

| Lever | When |
|---|---|
| Commitment tiers | Steady daily ingestion; discounted rate for a committed volume |
| Dedicated cluster | Very high ingestion (Microsoft guidance cites 100 GB per day or more) or CMK needs; commitment tier shared across linked workspaces |
| Sampling | Application traces; reduce volume while keeping statistical accuracy |
| Basic or Auxiliary plans | High-volume, rarely queried data |
| Retention per table | Keep long retention only where required |
| Daily cap | Safety net against runaway ingestion; alert at about 90% of the cap; not a cost-reduction method |
| Alert design | Lower log alert frequency, fewer rules covering more resources |

Alert costs: log search alerts are priced by evaluation frequency and scope; metric alerts by the
number of time series monitored; activity log, service health and resource health alerts are free.

## Monthly cost review

1. Run the `Usage` query by `DataType` (see [kql-queries.md](kql-queries.md)) for the last 31 days.
2. For the top five tables, find the top sources with `_BilledSize` grouped by resource or role.
3. For each, decide: reduce at source, sample, transform, change plan, change retention, or accept.
4. Check whether a commitment tier now fits the steady volume.
5. Record decisions and owners; re-run next month.

Finding billable volume by computer (run for one day only; it is resource intensive):

```kusto
find where TimeGenerated between (startofday(ago(1d)) .. startofday(now())) project _BilledSize, _IsBillable, Computer, Type
| where _IsBillable == true and Type != "Usage"
| summarize BillableDataBytes = sum(_BilledSize) by Computer, Type
| sort by BillableDataBytes desc
```
