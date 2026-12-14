# KQL query pack

All queries target the **workspace** schema (`AppRequests`, `AppDependencies`, `AppExceptions`,
`AppTraces`). When you query from the Application Insights resource, the classic names apply
(`requests`, `dependencies`, `exceptions`, `traces`) with columns such as `timestamp`, `duration`,
`success`, `itemCount`, `operation_Id` and `cloud_RoleName`.

Conventions used below:

- `sum(ItemCount)` instead of `count()` so results stay correct when telemetry is sampled.
- `TimeGenerated` filter first, so the engine scans less data.
- Narrow time ranges for exploratory queries; widen only when you need trends.

Key columns: `TimeGenerated`, `AppRoleName`, `OperationName`, `OperationId`, `Success` (bool),
`ResultCode`, `DurationMs`, `ItemCount`; on dependencies also `Target`, `DependencyType`, `Name`;
on exceptions `ExceptionType`, `ProblemId`, `OuterMessage`.

## Is the service failing?

Failure rate by role and operation:

```kusto
AppRequests
| where TimeGenerated > ago(1h)
| summarize total = sum(ItemCount), failed = sumif(ItemCount, Success == false) by AppRoleName, OperationName
| extend failureRatePct = round(100.0 * failed / total, 2)
| where total > 50                      // ignore low-traffic noise
| order by failureRatePct desc
```

Failure rate over time:

```kusto
AppRequests
| where TimeGenerated > ago(24h)
| summarize failed = sumif(ItemCount, Success == false), total = sum(ItemCount) by bin(TimeGenerated, 5m), AppRoleName
| extend failureRatePct = 100.0 * failed / total
| project TimeGenerated, AppRoleName, failureRatePct
| render timechart
```

Failed requests by result code:

```kusto
AppRequests
| where TimeGenerated > ago(1h) and Success == false
| summarize failed = sum(ItemCount) by OperationName, ResultCode
| top 10 by failed desc
```

## Is it slow?

Latency percentiles by operation:

```kusto
AppRequests
| where TimeGenerated > ago(1h)
| summarize requests = sum(ItemCount), percentiles(DurationMs, 50, 95, 99) by OperationName
| order by percentile_DurationMs_95 desc
```

Percentile trend for one role:

```kusto
AppRequests
| where TimeGenerated > ago(24h) and AppRoleName == "orders-api"
| summarize percentiles(DurationMs, 50, 95, 99) by bin(TimeGenerated, 15m)
| render timechart
```

Notes:

- Percentiles over sampled data are estimates; at low traffic, p99 is noisy. Show request counts next to percentiles.
- Compare against an SLO threshold instead of an average: `summarize slow = sumif(ItemCount, DurationMs > 500), total = sum(ItemCount)`.

## Which dependency is hurting us?

Top failing dependencies:

```kusto
AppDependencies
| where TimeGenerated > ago(1h) and Success == false
| summarize failures = sum(ItemCount) by AppRoleName, DependencyType, Target, ResultCode
| top 20 by failures desc
```

Slowest dependencies:

```kusto
AppDependencies
| where TimeGenerated > ago(1h)
| summarize calls = sum(ItemCount), p95 = percentile(DurationMs, 95) by DependencyType, Target, Name
| where calls > 20
| top 20 by p95 desc
```

Dependency failure rate trend for one target:

```kusto
AppDependencies
| where TimeGenerated > ago(6h) and Target has "sql"
| summarize failed = sumif(ItemCount, Success == false), total = sum(ItemCount) by bin(TimeGenerated, 5m)
| extend failureRatePct = 100.0 * failed / total
| render timechart
```

## What is throwing?

Top exception problems:

```kusto
AppExceptions
| where TimeGenerated > ago(24h)
| summarize occurrences = sum(ItemCount), sample = take_any(OuterMessage) by ProblemId, ExceptionType, AppRoleName
| top 20 by occurrences desc
```

New exceptions today versus the previous week:

```kusto
let recent = AppExceptions | where TimeGenerated > ago(1d) | distinct ProblemId;
let baseline = AppExceptions | where TimeGenerated between (ago(8d) .. ago(1d)) | distinct ProblemId;
recent
| join kind=leftanti baseline on ProblemId
```

## Follow one transaction end to end

Given an operation ID from a failed request:

```kusto
let op = "<operation-id>";
union AppRequests, AppDependencies, AppExceptions, AppTraces
| where TimeGenerated > ago(1d) and OperationId == op
| project TimeGenerated, Type, AppRoleName, OperationName, Name, Target, DurationMs, Success, ResultCode, ExceptionType, Message
| order by TimeGenerated asc
```

Find failed operations affecting the most users:

```kusto
AppRequests
| where TimeGenerated > ago(1h) and Success == false
| summarize failures = sum(ItemCount), users = dcount(UserId) by OperationName
| order by users desc
```

## Logs

Error-level traces by role (SeverityLevel 3 = Error, 4 = Critical):

```kusto
AppTraces
| where TimeGenerated > ago(1h) and SeverityLevel >= 3
| summarize count() by AppRoleName, bin(TimeGenerated, 5m)
| render timechart
```

## Telemetry health and cost

Billable ingestion per table per day (GB):

```kusto
Usage
| where TimeGenerated > ago(32d)
| where StartTime >= startofday(ago(31d)) and EndTime < startofday(now())
| where IsBillable == true
| summarize BillableDataGB = sum(Quantity) / 1000. by bin(StartTime, 1d), DataType
| render columnchart
```

Application Insights volume by resource (bytes):

```kusto
union AppAvailabilityResults, AppBrowserTimings, AppDependencies, AppExceptions, AppEvents, AppMetrics, AppPageViews, AppPerformanceCounters, AppRequests, AppSystemEvents, AppTraces
| where TimeGenerated >= startofday(ago(7d)) and TimeGenerated < startofday(now())
| summarize sum(_BilledSize) by _ResourceId, bin(TimeGenerated, 1d)
```

Noisiest log sources inside a table:

```kusto
AppTraces
| where TimeGenerated > ago(1d)
| summarize GB = sum(_BilledSize) / 1e9, rows = count() by AppRoleName, SeverityLevel
| order by GB desc
```

## Making queries reusable

- Save common filters as workspace functions (for example `ProdRequests()`), and build alerts and workbooks on them.
- Keep query packs in source control and deploy them with infrastructure code.
- Prefer `has` over `contains` for whole-term string matching; it uses the term index.
- Use `project` early to drop unused columns in large unions.
