---
name: devops-delivery-metrics
description: >-
  Computes and reviews the current DORA software delivery metrics from a deployment and
  incident export: deployment frequency, median change lead time, change fail rate, median
  failed-deployment recovery time and deployment rework rate. Use when the user needs a
  delivery dashboard, a release retrospective, a DORA baseline, a CI or release gate, or a
  deterministic report that takes its window from the data instead of inventing bands.
license: MIT
metadata:
  category: operations
  version: "1.0.0"
  author: "Hazem Ali"
  tags: "DORA metrics, deployment frequency, change lead time, change fail rate, recovery time, rework rate, DevOps, delivery performance"
---

# DevOps Delivery Metrics

Delivery metrics are only useful when the unit, the window and the counting rule are explicit. This
skill computes the current DORA five-metric model from one JSON export: deployment frequency,
median change lead time, change fail rate, median failed-deployment recovery time and deployment
rework rate. The window comes from the data; the tool does not choose a reporting period.

**Aggregation is explicit.** DORA defines each interval and ratio; this skill reports the median
for time and a deployment-based rate for failures. The median is this skill's aggregation, not a
DORA band.

**No fixed bands.** DORA's page describes the metric definitions, not elite/high/medium/low bands
for every definition. This skill does not assert any band and does not set a default ceiling. A gate
is an optional local target supplied on the command line.

## When to use

- A team wants a DORA baseline from deployment and incident timestamps.
- A release retrospective needs frequency, lead time, failure, recovery or rework.
- A CI or release gate needs an explicit, opted-in target.
- A dashboard export must be checked for ordering and window mistakes.
- You need to separate deployment counts from incident counts without double counting.
- A report compares two periods and needs the window difference made explicit.
- A deployment is marked failed but has several incidents and must count once.
- A reviewer wants the median recovery interval, not an average of all incidents.

## When not to use

- You need a full DevOps transformation plan: use `devops-cicd`.
- You need SLOs, error budgets or incident command: use `reliability-engineering`.
- You need telemetry pipelines or dashboards: use `observability-engineering`.
- You need capacity or traffic forecasting: use `capacity-planning`.
- You need code-level performance: use `performance-engineering`.
- You have no timestamps or incident linkage; fix the data first.

## Core principles

1. **The window is data.** Read `from` and `to` from the export. Do not silently substitute “last 30
   days” or compare reports with different windows.
2. **Count deployments, not incidents.** Change fail rate counts a failed deployment once even when
   several incidents link to it.
3. **Use medians for time.** Change lead time and recovery time are medians; one very old commit or
   one long incident should not define the typical value.
4. **Recovery needs a failed deployment.** Failed-deployment recovery time uses incidents linked to
   deployments marked `failed: true`.
5. **Rework is its own flag.** Rework rate is the share of deployments marked as unplanned and
   incident-driven, not every rollback you can find.
6. **Gates are optional.** No gate flags means `RESULT`, not an implicit target. Every gate is a
   local policy choice with no default.
7. **Reject bad time.** Missing timestamps, reversed order and events outside the window are invalid
   input, not zeroes.

## Workflow

1. **Export one window.** Record `from`, `to`, deployments and linked incidents.
2. **Validate the timestamps.** Every deployment needs `committed_at` and `deployed_at`; every
   incident needs `detected_at` and `resolved_at`.
3. **Compute the five metrics.** Frequency per day, median lead hours, change fail rate, median
   recovery hours and rework rate.
4. **Read the baseline.** With no gates the report is `RESULT`; record the window and the counts.
5. **Add gates only when local policy exists.** Choose each ceiling from a decision, not a copied
   band.
6. **Review the misses.** A failed gate names the metric and the comparison; fix the process or the
   target deliberately.
7. **Keep the report.** Store the JSON with the release record so the window and counts are auditable.

## Decision guide

| Situation | Prefer | Because |
|---|---|---|
| Baseline report | No gate flags | The output is `RESULT`, not a pass/fail judgement |
| Local release target | One or more explicit gate flags | The target is visible and owned |
| Several incidents on one bad deployment | Count the deployment once | Change fail rate is deployment-based |
| One very old commit | Median lead time | The median is robust to an outlier |
| Failed deployment with no incident | Recovery `null` | There is no measured recovery interval |
| Incident on a successful deployment | Count it in change fail rate | The deployment still required intervention |
| Comparing two reports | Same documented window | Frequency and counts depend on the window |

## Examples

Python: run the default report and consume its JSON contract.

```python
import json
import subprocess
import sys

result = subprocess.run(
    [sys.executable, "scripts/dora_metrics.py", "assets/examples/deployments.json", "--json"],
    capture_output=True, text=True, check=True)
report = json.loads(result.stdout)
assert report["tool"] == "dora-metrics" and report["status"] == "RESULT"
metrics = report["metrics"]
print("python", metrics["deployment_frequency_per_day"], metrics["median_change_lead_time_hours"])
```

TypeScript: median change lead time from six deployments.

```ts
const lead = [3, 6, 1, 0.5, 8, 1.25].sort((a, b) => a - b);
const median = (lead[2] + lead[3]) / 2;
if (median !== 2.125) throw new Error("median");
console.log("typescript", median);
```

Go: change fail rate counts the deployment once, not each incident.

```go
package main

import "fmt"

func main() {
	total := 6.0
	failedDeployments := 2.0
	rate := failedDeployments / total
	if rate != 2.0/6.0 {
		panic(rate)
	}
	fmt.Printf("go %.4f\n", rate)
}
```

Rust: deployment frequency from the data window.

```rust
fn main() {
    let deployments = 6.0;
    let days = 30.0;
    let frequency = deployments / days;
    assert_eq!(frequency, 0.2);
    println!("rust {}", frequency);
}
```

## Patterns and anti-patterns

```text
✅ Do: run a baseline with no gate flags.
  python3 scripts/dora_metrics.py assets/examples/deployments.json
❌ Don't: attach a copied target with no local decision.
  python3 scripts/dora_metrics.py assets/examples/deployments.json --max-change-failure-rate 0.1

✅ Do: give every deployment both timestamps inside the stated window.
  {"id": "d1", "committed_at": "2026-01-02T09:00:00Z", "deployed_at": "2026-01-02T12:00:00Z"}
❌ Don't: omit the deployment timestamp and expect a metric.
  {"id": "d1", "committed_at": "2026-01-02T09:00:00Z"}

✅ Do: count the union of failed deployments and deployments with incidents.
  failure_rate = len(failed_ids | incident_ids) / total
❌ Don't: add the incident count to the failed count.
  failure_rate = (len(failed_ids) + len(incidents)) / total

✅ Do: report the median lead time.
  median_lead = statistics.median(lead_hours)
❌ Don't: let one very old commit dominate the typical value.
  mean_lead = sum(lead_hours) / len(lead_hours)

✅ Do: use incidents linked to failed deployments for recovery.
  recovery = [i for i in incidents if i.deployment_id in failed_ids]
❌ Don't: treat every incident as a failed-deployment recovery.
  recovery = [i for i in incidents]
```

## Verification

| Check | Command | Proves | Does not prove |
|---|---|---|---|
| Baseline | `python3 scripts/dora_metrics.py assets/examples/deployments.json` | The five metrics compute as `RESULT` with no gates | That the process is healthy |
| Met gates | `python3 scripts/dora_metrics.py assets/examples/deployments.json --min-deploy-frequency 0.1 --max-lead-time-hours 3 --max-change-failure-rate 0.4 --max-recovery-hours 6 --max-rework-rate 0.2` | All five optional gates can pass together | That the targets are right |
| Missed gate | `python3 scripts/dora_metrics.py assets/examples/deployments.json --max-change-failure-rate 0.2` | A missed gate names the metric and exits 1 | That the target is justified |
| Invalid event | `python3 scripts/dora_metrics.py assets/examples/invalid.json` | Missing timestamps are invalid input | That all bad data is caught |
| JSON contract | `python3 scripts/dora_metrics.py PATH --json` | CI can read `schema_version`, `tool`, `ok` and `metrics` | The quality of the window |

## Checklist

- [ ] The window is recorded and identical across compared reports.
- [ ] Every deployment has `committed_at` and `deployed_at` inside the window.
- [ ] Every incident has `detected_at`, `resolved_at` and a known deployment.
- [ ] Change fail rate counts a deployment once.
- [ ] Lead time and recovery use medians.
- [ ] Recovery only uses incidents linked to failed deployments.
- [ ] Any gate is a documented local target, not a copied band.
- [ ] Rate gates are entered as fractions from 0 to 1.
- [ ] The JSON report is stored with the release record.

## Sharp edges

- **Frequency depends on the window.** A shorter or longer window changes the per-day number; state
  the window with the result.
- **A failed deployment is not an incident count.** One bad deployment can have many incidents and
  still counts once in change fail rate.
- **Recovery can be null.** A failed deployment with no linked incident has no measured interval; a
  recovery gate cannot be met when the value is unavailable.
- **No default ceiling.** The tool does not choose a “good” change fail rate, lead time or rework
  rate. Gates are opt-in.
- **No fixed bands.** Do not paste an elite/high/medium/low table onto a different metric definition
  without a source for that definition.
- **Timestamps are not time zones.** Use ISO timestamps with an explicit offset or `Z`; naive values
  are read as UTC here.
- **Rates are fractions.** `--max-change-failure-rate` and `--max-rework-rate` take `0..1`, not a
  percentage; `0.2` is twenty percent.
- **One export is one window.** Multi-window comparison is a reporting decision; run each window
  separately and keep the JSON.
- **A baseline is not a target.** `RESULT` means the numbers are reported, not that they are good.

## Related skills

- `devops-cicd` — pipelines, deployment strategy and release engineering.
- `reliability-engineering` — SLOs, incidents and error budgets.
- `observability-engineering` — metrics, logs and traces for delivery events.
- `capacity-planning` — demand, queueing and fleet sizing.
- `performance-engineering` — code and service latency.
- `mission-critical-operations` — operating a high-consequence service.
- `software-lifecycle` — lifecycle stage metrics and release evidence.

## Reference files

| File | Read it when |
|---|---|
| [references/dora-metrics-facts.md](references/dora-metrics-facts.md) | You need the five definitions, formulas, data contract or gate semantics |

## Sources

- [DORA software delivery performance metrics](https://dora.dev/guides/dora-metrics-four-keys/):
  describes the current five-metric model — “Change lead time”, “Deployment frequency”, “Failed
  deployment recovery time”, “Change fail rate” and “Deployment rework rate” — with definitions
  based on committed-to-deployed time, deployments per period, recovery from a failed deployment,
  deployments requiring immediate intervention, and unplanned incident-driven deployments.
